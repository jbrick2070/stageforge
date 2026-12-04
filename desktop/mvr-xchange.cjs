'use strict';

const net = require('node:net');
const { createHash, randomUUID } = require('node:crypto');
const { isAuthorizedDmxSender } = require('./dmx-ipc.cjs');
const { isDmxAuthority, sameAuthority } = require('./output-interlock.cjs');

const LOOPBACK = '127.0.0.1';
const PROVIDER = 'StageForge';
const EVENT_CHANNEL = 'stageforge:mvr-xchange-event';
const MAX_CONNECTIONS = 8;
const MAX_STORED_COMMITS = 4;
const MAX_OUTGOING_TRANSFERS = 2;
const MAX_CONTROL_FRAMES_PER_SECOND = 64;
const FRAME_TIMEOUT_MS = 20_000;
const IDLE_PEER_MS = 5 * 60_000;

const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const localInterface = ({ address, internal }) => address === LOOPBACK ||
  (!internal && net.isIPv4(address) && Number(address.split('.', 1)[0]) > 0 && Number(address.split('.', 1)[0]) < 224);
const validPort = (value, min = 0) => Number.isInteger(value) && value >= min && value <= 65535;
const validHost = value => typeof value === 'string' && value.length <= 253 &&
  (net.isIPv4(value) || /^(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)*[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?$/i.test(value));
const asBytes = value => ArrayBuffer.isView(value) && Object.prototype.toString.call(value) === '[object Uint8Array]';

function createMvrXchange({ protocol, listInterfaces, isRestricted = () => false }) {
  const {
    MvrXchangeFrameDecoder, MAX_JSON_BYTES, MAX_MVR_BYTES, MAX_MVR_XCHANGE_OFFERS,
    encodeMvrXchangeMessage, encodeMvrXchangeFile, isMvrXchangeUuid, validateMvrXchangeMessage, validateMvrXchangeArchive,
  } = protocol;
  const stationUuid = randomUUID();
  const lastByWindow = new Map();
  let current = null;
  let admissionsClosed = false;

  function authorized(event) {
    return isAuthorizedDmxSender(event) && !isRestricted(event.sender.id) &&
      !new URL(event.senderFrame.url).searchParams.has('view') &&
      !new URL(event.sender.getURL()).searchParams.has('view');
  }

  function live(session) {
    return session === current && session.phase === 'listening' && !admissionsClosed && authorized(session.event);
  }

  function publish(session, payload) {
    if (!authorized(session.event)) return;
    try { session.event.sender.send(EVENT_CHANNEL, { ...payload, authority: session.authority }); } catch { /* renderer closed */ }
  }

  function status(session, error = null) {
    const result = { type: 'status', authority: session.authority, phase: session.phase,
      port: session.phase === 'listening' ? session.port : null, error };
    publish(session, result);
    return result;
  }

  function sendJson(connection, message) {
    if (connection.socket.destroyed) return;
    const encoded = encodeMvrXchangeMessage(message);
    const buffered = connection.sending ? connection.queuedBytes : connection.socket.writableLength;
    if (buffered + encoded.length > 2 * MAX_JSON_BYTES) throw new Error('MVR-xchange peer is not reading control messages.');
    if (connection.sending) {
      connection.queuedBytes += encoded.length;
      connection.queue.push(encoded);
    } else {
      connection.socket.write(encoded);
    }
  }

  function station(session) {
    return { Provider: PROVIDER, StationName: PROVIDER, StationUUID: stationUuid, verMajor: 1, verMinor: 6,
      Commits: [...session.commits.values()].map(commit => commit.message), StageForgeListenPort: session.port };
  }

  function transferEvent(session, transfer, phase, error = null, detail = {}) {
    if (!live(session)) return;
    const { peerSessionId, commitUuid, transferId } = transfer;
    publish(session, { type: 'transfer', peerSessionId, commitUuid, transferId, phase, error, ...detail });
  }

  function finishTransfer(session, transfer, phase, error, detail) {
    if (session.transfer !== transfer) return;
    if (phase === 'received') {
      // Keep one unacknowledged binary IPC event even when the editor is stalled.
      transfer.awaitingAck = true;
    } else {
      session.transfer = null;
    }
    transferEvent(session, transfer, phase, error, detail);
  }

  function remoteResponse(connection, bytes, message) {
    const { session, pending: transfer } = connection;
    if (!transfer) throw new Error('Unsolicited MVR-xchange transfer response.');
    connection.pending = null;
    clearTimeout(transfer.deadline);
    if (transfer.cancelled) {
      const queued = session.transfer;
      if (queued?.connection === connection) beginRequest(queued);
      return;
    }
    if (message) {
      finishTransfer(session, transfer, 'failed', message.Message || 'The peer could not provide the offered MVR.');
    } else {
      validateMvrXchangeArchive(bytes);
      const digestSha256 = createHash('sha256').update(bytes).digest('hex');
      finishTransfer(session, transfer, 'received', null, { bytes, digestSha256 });
    }
    if (connection.mode === 'download') connection.socket.destroySoon();
  }

  function showPeer(connection, connected) {
    const { session, peer } = connection;
    if (live(session)) publish(session, { type: 'peer', peerSessionId: peer.id, stationName: peer.name, connected });
  }

  function announce(connection, message) {
    const { session, peer } = connection;
    if (message.StationUUID !== peer.stationUuid) throw new Error('MVR-xchange commit did not match the joined station.');
    if (message.ForStationsUUID.length && !message.ForStationsUUID.includes(stationUuid)) return;
    const { FileUUID: commitUuid, FileSize: fileSize, Comment: comment } = message;
    const fileName = message.FileName || `${commitUuid}.mvr`;
    const prior = peer.offers.get(commitUuid);
    if (prior) {
      if (prior.fileSize !== fileSize || prior.fileName !== fileName || prior.comment !== comment) {
        throw new Error('MVR-xchange commit metadata changed for the same UUID.');
      }
      return;
    }
    if (peer.offers.size === MAX_MVR_XCHANGE_OFFERS) throw new Error('This MVR-xchange station has too many outstanding offers.');
    const offer = { peerSessionId: peer.id, stationName: peer.name, commitUuid, fileName, comment, fileSize };
    peer.offers.set(commitUuid, offer);
    publish(session, { type: 'offer', ...offer });
  }

  function join(connection, message) {
    const { session, socket, peer } = connection;
    const { StationUUID, StationName, StageForgeListenPort, Provider } = message;
    if (StationUUID === stationUuid || (peer && peer.stationUuid !== StationUUID)) {
      throw new Error('MVR-xchange station UUID is already in use.');
    }
    for (const other of [...session.sockets]) {
      if (other !== connection && other.peer?.stationUuid === StationUUID) {
        if (other.socket.destroyed || !other.socket.writable) other.socket.destroy();
        else throw new Error('MVR-xchange station UUID is already in use.');
      }
    }
    const endpoint = Provider === PROVIDER && StageForgeListenPort && net.isIPv4(socket.remoteAddress)
      ? { host: socket.remoteAddress, port: StageForgeListenPort } : null;
    const changed = !peer || peer.name !== StationName;
    if (peer) {
      peer.name = StationName;
      peer.endpoint = endpoint;
    } else {
      connection.peer = { id: randomUUID(), name: StationName, stationUuid: StationUUID, endpoint, offers: new Map() };
    }
    connection.mode = 'peer';
    clearTimeout(connection.openDeadline);
    socket.setKeepAlive(true, 15_000);
    socket.setTimeout(IDLE_PEER_MS);
    if (message.Type === 'MVR_JOIN') sendJson(connection, { Type: 'MVR_JOIN_RET', OK: true, ...station(session) });
    if (changed) showPeer(connection, true);
    for (const commit of message.Commits) announce(connection, commit);
    connection.onJoined?.();
  }

  async function sendFile(connection, bytes, singleUse) {
    const { session, socket } = connection;
    connection.sending = true;
    session.senders.add(connection);
    let deadline = setTimeout(() => socket.destroy(), FRAME_TIMEOUT_MS).unref();
    try {
      for (const chunk of encodeMvrXchangeFile(bytes)) {
        if (!live(session) || socket.destroyed) break;
        await new Promise((resolve, reject) => socket.write(chunk, error => error ? reject(error) : resolve()));
        clearTimeout(deadline);
        deadline = setTimeout(() => socket.destroy(), FRAME_TIMEOUT_MS).unref();
      }
      if (!live(session) || socket.destroyed) return;
      for (const packet of connection.queue) socket.write(packet);
      if (singleUse) socket.end();
    } catch {
      socket.destroy();
    } finally {
      clearTimeout(deadline);
      connection.sending = false;
      connection.queue.length = 0;
      connection.queuedBytes = 0;
      session.senders.delete(connection);
    }
  }

  function serveRequest(connection, message, singleUse) {
    const { session, socket } = connection;
    const direct = [...session.sockets].some(control => control.peer?.stationUuid === message.StageForgeSenderUUID &&
      control.socket.remoteAddress === socket.remoteAddress);
    if (singleUse && (!message.StageForgeSenderUUID || !direct || !message.FromStationUUID.includes(stationUuid))) {
      throw new Error('MVR-xchange transfer request requires a joined station.');
    }
    const requested = message.FileUUID || [...session.commits.keys()].at(-1);
    const commit = session.commits.get(requested);
    const available = !message.FromStationUUID.length || message.FromStationUUID.includes(stationUuid);
    const busy = connection.sending || session.senders.size >= MAX_OUTGOING_TRANSFERS;
    if (!available || !commit || busy) {
      sendJson(connection, { Type: 'MVR_REQUEST_RET', OK: false,
        Message: busy ? 'The station is already sending transfers.' : 'The requested commit is unavailable.' });
      if (singleUse) socket.end();
      return;
    }
    if (singleUse) {
      connection.mode = 'upload';
      clearTimeout(connection.openDeadline);
    }
    void sendFile(connection, commit.bytes, singleUse);
  }

  function receiveFrame(connection, frame) {
    const { session, mode, peer, socket } = connection;
    if (!live(session) || socket.destroyed) return;
    if (frame.type === 'file') return remoteResponse(connection, frame.bytes, null);
    const message = frame.message;
    if (mode === 'download') {
      if (message.Type !== 'MVR_REQUEST_RET') throw new Error('Unexpected MVR-xchange transfer message.');
      return remoteResponse(connection, null, message);
    }
    if (mode === 'joining') {
      if (message.Type !== 'MVR_JOIN_RET' || !message.OK) throw new Error('Peer did not accept the MVR-xchange join.');
      return join(connection, message);
    }
    if ((mode === 'incoming' || mode === 'peer') && message.Type === 'MVR_JOIN') return join(connection, message);
    if (mode === 'incoming' && message.Type === 'MVR_REQUEST') return serveRequest(connection, message, true);
    if (mode !== 'peer') throw new Error('Join an MVR-xchange session before exchanging commits.');
    switch (message.Type) {
      case 'MVR_LEAVE':
        if (message.FromStationUUID !== peer.stationUuid) throw new Error('MVR-xchange leave did not match the joined station.');
        if (connection.sending) socket.destroy();
        else {
          socket.end(encodeMvrXchangeMessage({ Type: 'MVR_LEAVE_RET', OK: true }));
          socket.destroySoon();
        }
        break;
      case 'MVR_COMMIT':
        announce(connection, message);
        sendJson(connection, { Type: 'MVR_COMMIT_RET', OK: true });
        break;
      case 'MVR_REQUEST': return serveRequest(connection, message, false);
      case 'MVR_REQUEST_RET': return remoteResponse(connection, null, message);
      case 'MVR_COMMIT_RET':
      case 'MVR_LEAVE_RET': break;
      default: throw new Error('Unexpected MVR-xchange message for this peer.');
    }
  }

  function failConnection(connection, reason) {
    const { session } = connection;
    connection.error = reason;
    const transfer = session.transfer;
    if (transfer?.connection === connection && !transfer.awaitingAck) finishTransfer(session, transfer, 'failed', reason);
    connection.socket.destroy();
  }

  function attach(session, socket, mode) {
    const connection = { session, socket, mode, peer: null, pending: null, sending: false, queue: [], queuedBytes: 0 };
    let controlWindowStart = 0;
    let controlFrames = 0;
    const decoder = new MvrXchangeFrameDecoder({ admitFile(length) {
      const transfer = connection.pending;
      if (!transfer || length !== transfer.fileSize) throw new Error('Unexpected MVR-xchange file or advertised size mismatch.');
      return !transfer.cancelled;
    } });
    connection.decoder = decoder;
    session.sockets.add(connection);
    socket.setNoDelay(true);
    socket.setTimeout(FRAME_TIMEOUT_MS, () => failConnection(connection, 'MVR-xchange peer timed out.'));
    connection.openDeadline = setTimeout(() => failConnection(connection, 'MVR-xchange connection timed out.'), FRAME_TIMEOUT_MS).unref();
    connection.closed = new Promise(resolve => socket.once('close', () => {
      clearTimeout(connection.openDeadline);
      clearTimeout(connection.frameDeadline);
      clearTimeout(connection.pending?.deadline);
      decoder.discardFile();
      session.sockets.delete(connection);
      const transfer = session.transfer;
      if (!transfer?.awaitingAck && (transfer?.connection === connection || transfer?.control === connection)) {
        const error = connection.error || 'The MVR-xchange peer disconnected.';
        finishTransfer(session, transfer, 'failed', error);
        transfer.connection.socket.destroy();
      }
      if (connection.peer) showPeer(connection, false);
      resolve();
    }));
    socket.on('data', chunk => {
      if (!live(session)) { void stopForWindow(session.wcId); return; }
      try {
        decoder.read(chunk, frame => {
          clearTimeout(connection.frameDeadline);
          connection.frameDeadline = null;
          if (frame.type === 'json') {
            const now = performance.now();
            if (now - controlWindowStart >= 1000) {
              controlWindowStart = now;
              controlFrames = 0;
            }
            if (++controlFrames > MAX_CONTROL_FRAMES_PER_SECOND) throw new Error('Too many MVR-xchange control messages.');
          }
          receiveFrame(connection, frame);
        });
        if (decoder.inProgress) {
          clearTimeout(connection.frameDeadline);
          connection.frameDeadline = setTimeout(() => failConnection(connection, 'Incomplete MVR-xchange frame timed out.'), FRAME_TIMEOUT_MS).unref();
        }
        const transfer = connection.pending;
        if (transfer && !transfer.cancelled) {
          clearTimeout(transfer.deadline);
          transfer.deadline = setTimeout(() => failConnection(connection, 'MVR-xchange transfer timed out.'), FRAME_TIMEOUT_MS).unref();
          if (!transfer.reportedProgress && decoder.fileBytesRead > 0) {
            transfer.reportedProgress = true;
            transferEvent(session, transfer, 'receiving', null, { receivedBytes: decoder.fileBytesRead });
          }
        }
      } catch (error) {
        failConnection(connection, error.message);
      }
    });
    socket.on('end', () => {
      try { decoder.finish(); } catch (error) { failConnection(connection, error.message); }
    });
    socket.on('error', () => failConnection(connection, 'MVR-xchange TCP connection failed.'));
    return connection;
  }

  function start(event, authority, config) {
    if (admissionsClosed) throw new Error('StageForge is closing.');
    if (!exact(config, ['address', 'port']) || !validPort(config.port) ||
        (config.address !== LOOPBACK && !listInterfaces().some(iface => iface.address === config.address && localInterface(iface)))) {
      throw new Error('Choose an available local IPv4 interface and a TCP port from 0 to 65535.');
    }
    const wcId = event.sender.id;
    const prior = lastByWindow.get(wcId);
    if (current?.wcId === wcId && current.phase !== 'stopping' && sameAuthority(current.authority, authority) &&
        current.address === config.address && current.requestedPort === config.port) return current.ready;
    if (prior && prior.authority.generation >= authority.generation) {
      throw new Error('Stale MVR-xchange session request.');
    }
    if (current) throw new Error('MVR-xchange is busy in another attempt or window.');
    const server = net.createServer();
    server.maxConnections = MAX_CONNECTIONS;
    const session = { server, event, authority, wcId, address: config.address, requestedPort: config.port, phase: 'starting',
      sockets: new Set(), commits: new Map(), commitBytes: 0, senders: new Set(), transfer: null };
    current = session;
    lastByWindow.set(wcId, { authority, document: false });
    server.on('connection', socket => {
      if (!live(session) || session.sockets.size >= MAX_CONNECTIONS) socket.destroy();
      else attach(session, socket, 'incoming');
    });
    session.ready = new Promise((resolve, reject) => {
      session.rejectStart = reject;
      server.once('listening', () => {
        if (current !== session || session.phase !== 'starting' || !authorized(event) || admissionsClosed) {
          void stopForWindow(wcId);
          return;
        }
        session.port = server.address().port;
        session.phase = 'listening';
        resolve(status(session));
      });
      server.on('error', () => {
        const error = 'Could not open or maintain the MVR-xchange listener on the selected interface and port.';
        reject(new Error(error));
        void stopForWindow(wcId, error);
      });
      server.listen({ host: config.address, port: config.port, exclusive: true });
    });
    status(session);
    return session.ready;
  }

  function stopForWindow(wcId, error = null) {
    const session = current;
    if (!session || (wcId !== undefined && session.wcId !== wcId)) return Promise.resolve();
    if (session.stopPromise) return session.stopPromise;
    session.phase = 'stopping';
    session.rejectStart(new Error('MVR-xchange startup was cancelled.'));
    const connections = [...session.sockets];
    const serverClose = new Promise(resolve => session.server.close(() => resolve()));
    for (const connection of connections) {
      const { socket } = connection;
      if (connection.peer && !connection.sending && !socket.destroyed && !socket.writableLength) {
        socket.end(encodeMvrXchangeMessage({ Type: 'MVR_LEAVE', FromStationUUID: stationUuid }));
        socket.destroySoon();
      } else socket.destroy();
    }
    session.stopPromise = Promise.all([serverClose, ...connections.map(connection => connection.closed)]).then(() => {
      session.transfer = null;
      session.commits.clear();
      if (current === session) current = null;
      session.phase = 'off';
      status(session, error);
    });
    status(session);
    return session.stopPromise;
  }

  function connect(session, host, port) {
    if (!validHost(host) || !validPort(port, 1)) throw new Error('Enter a peer host and a TCP port from 1 to 65535.');
    if (session.sockets.size >= MAX_CONNECTIONS) throw new Error('The MVR-xchange connection limit has been reached.');
    const socket = net.createConnection({ host, port, family: 4, localAddress: session.address });
    const connection = attach(session, socket, 'joining');
    return new Promise((resolve, reject) => {
      const onClose = () => reject(new Error(connection.error || 'Could not connect to the MVR-xchange peer.'));
      socket.once('close', onClose);
      connection.onJoined = () => {
        connection.onJoined = null;
        socket.off('close', onClose);
        resolve(true);
      };
      socket.once('connect', () => {
        if (!live(session)) { socket.destroy(); return; }
        try { sendJson(connection, { Type: 'MVR_JOIN', ...station(session) }); } catch (error) { failConnection(connection, error.message); }
      });
    });
  }

  function offer(session, fileName, comment, bytes) {
    if (typeof fileName !== 'string' || typeof comment !== 'string') throw new Error('MVR-xchange requires a file name and comment.');
    if (!asBytes(bytes) || bytes.byteLength > MAX_MVR_BYTES || !bytes.byteLength) throw new Error('MVR-xchange requires a bounded MVR file.');
    const message = validateMvrXchangeMessage({ Type: 'MVR_COMMIT', verMajor: 1, verMinor: 6, FileSize: bytes.byteLength,
      FileUUID: randomUUID(), StationUUID: stationUuid, FileName: fileName, Comment: comment });
    validateMvrXchangeArchive(bytes);
    while (session.commits.size >= MAX_STORED_COMMITS || session.commitBytes + bytes.byteLength > MAX_MVR_BYTES) {
      const first = session.commits.keys().next().value;
      session.commitBytes -= session.commits.get(first).bytes.byteLength;
      session.commits.delete(first);
    }
    session.commits.set(message.FileUUID, { message, bytes: new Uint8Array(bytes) });
    session.commitBytes += bytes.byteLength;
    for (const connection of session.sockets) {
      if (!connection.peer) continue;
      try { sendJson(connection, message); } catch (error) { failConnection(connection, error.message); }
    }
    return true;
  }

  function beginRequest(transfer) {
    const { connection, control, commitUuid } = transfer;
    clearTimeout(connection.openDeadline);
    connection.pending = transfer;
    transfer.deadline = setTimeout(() => failConnection(connection, 'MVR-xchange transfer timed out.'), FRAME_TIMEOUT_MS).unref();
    sendJson(connection, { Type: 'MVR_REQUEST', FileUUID: commitUuid, FromStationUUID: [control.peer.stationUuid],
      ...(connection === control ? {} : { StageForgeSenderUUID: stationUuid }) });
  }

  function request(session, command) {
    if (session.transfer) throw new Error('Finish the current MVR-xchange transfer first.');
    const control = [...session.sockets].find(connection => connection.peer?.id === command.peerSessionId);
    const offer = control?.peer.offers.get(command.commitUuid);
    if (!offer || control.socket.destroyed) throw new Error('This MVR-xchange offer is no longer available.');
    const endpoint = control.peer.endpoint;
    if (endpoint && session.sockets.size >= MAX_CONNECTIONS) throw new Error('The MVR-xchange connection limit has been reached.');
    const transfer = { ...offer, transferId: command.transferId, control, connection: control };
    session.transfer = transfer;
    if (endpoint) {
      const socket = net.createConnection({ ...endpoint, family: 4, localAddress: session.address });
      const connection = attach(session, socket, 'download');
      transfer.connection = connection;
      socket.once('connect', () => {
        if (!live(session) || session.transfer !== transfer) return;
        try { beginRequest(transfer); } catch (error) { failConnection(connection, error.message); }
      });
    }
    transferEvent(session, transfer, 'receiving');
    if (!endpoint && session.transfer === transfer && !control.pending) {
      try { beginRequest(transfer); } catch (error) { failConnection(control, error.message); }
    }
    return true;
  }

  function endRequest(session, command) {
    const transfer = session.transfer;
    if (!transfer || transfer.transferId !== command.transferId || transfer.commitUuid !== command.commitUuid ||
        transfer.peerSessionId !== command.peerSessionId || (command.type === 'ack') !== Boolean(transfer.awaitingAck)) return false;
    session.transfer = null;
    if (command.type === 'cancel') {
      transfer.cancelled = true;
      if (transfer.connection !== transfer.control) transfer.connection.socket.destroy();
      else if (transfer.connection.pending === transfer) transfer.connection.decoder.discardFile();
      transferEvent(session, transfer, 'cancelled');
    }
    return true;
  }

  async function onControl(event, command) {
    if (!authorized(event)) throw new Error('MVR-xchange requires an authorized desktop editor.');
    if (exact(command, ['type']) && command.type === 'listInterfaces') {
      return listInterfaces().filter(localInterface).map(({ name, address }) => ({ name, address }));
    }
    if (!isDmxAuthority(command?.authority)) throw new Error('Invalid MVR-xchange authority.');
    const { authority, type } = command;
    const wcId = event.sender.id;
    const prior = lastByWindow.get(wcId);
    if (type === 'start' && exact(command, ['type', 'authority', 'config'])) return start(event, authority, command.config);
    if (type === 'document' && exact(command, ['type', 'authority'])) {
      if (prior && authority.generation <= prior.authority.generation) {
        if (prior.document && sameAuthority(prior.authority, authority)) {
          await stopForWindow(wcId);
          return true;
        }
        throw new Error('Stale MVR-xchange document change.');
      }
      lastByWindow.set(wcId, { authority, document: true });
      await stopForWindow(wcId);
      return true;
    }
    if (type === 'stop' && exact(command, ['type', 'authority']) && sameAuthority(prior?.authority, authority)) {
      await stopForWindow(wcId);
      return true;
    }
    const session = current;
    if (!session || session.wcId !== wcId || !live(session) || !sameAuthority(session.authority, authority)) {
      throw new Error('Invalid or stale MVR-xchange session request.');
    }
    if (type === 'connect' && exact(command, ['type', 'authority', 'host', 'port'])) return connect(session, command.host, command.port);
    if (type === 'offer' && exact(command, ['type', 'authority', 'fileName', 'comment', 'bytes'])) {
      return offer(session, command.fileName, command.comment, command.bytes);
    }
    if (['request', 'cancel', 'ack'].includes(type) && exact(command, ['type', 'authority', 'peerSessionId', 'commitUuid', 'transferId']) &&
        isMvrXchangeUuid(command.peerSessionId) && isMvrXchangeUuid(command.commitUuid) && isMvrXchangeUuid(command.transferId)) {
      return type === 'request' ? request(session, command) : endRequest(session, command);
    }
    throw new Error('Invalid MVR-xchange command.');
  }

  return { onControl, stopForWindow, forgetWindow(wcId) { lastByWindow.delete(wcId); return stopForWindow(wcId); },
    closeAdmissions() { admissionsClosed = true; }, get active() { return current !== null; } };
}

module.exports = { createMvrXchange };
