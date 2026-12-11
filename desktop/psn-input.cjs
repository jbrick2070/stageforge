'use strict';

const dgram = require('node:dgram');
const { isIPv4 } = require('node:net');
const { performance } = require('node:perf_hooks');
const { isAuthorizedDmxSender } = require('./dmx-ipc.cjs');
const { isDmxAuthority, sameAuthority } = require('./output-interlock.cjs');

const PSN_PORT = 56565;
const PSN_MULTICAST_ADDRESS = '236.10.10.10';
const INPUT_TICK_MS = 17;
const MAX_BATCH_PACKETS = 32;
const MAX_DATAGRAMS_PER_TICK = 128;
const MAX_COUNTER = 0xffffffff;
const LOOPBACK = '127.0.0.1';

const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const localInterface = ({ address, internal }) => address === LOOPBACK ||
  (!internal && isIPv4(address) && Number(address.split('.', 1)[0]) > 0 && Number(address.split('.', 1)[0]) < 224);

function validatePsnConfig(config, interfaces) {
  if (!exact(config, ['address', 'port', 'multicast']) || !Number.isInteger(config.port) ||
      config.port < 0 || config.port > 65535 || typeof config.multicast !== 'boolean') {
    throw new Error('Choose a PSN port from 0 to 65535 and an explicit receive interface.');
  }
  if (config.address !== LOOPBACK && !interfaces.some(iface => iface.address === config.address && localInterface(iface))) {
    throw new Error('Choose an available local IPv4 interface for PSN input.');
  }
  return config;
}

async function acquirePsnInput(onPacket, { port = PSN_PORT, address, multicast, onError, dgramModule = dgram }) {
  const socket = dgramModule.createSocket('udp4');
  let listening = false;
  let joined = false;
  let closePromise;
  let rejectBind;
  const fail = error => listening ? onError(error) : rejectBind(error);

  function release() {
    if (!closePromise) {
      socket.off('message', onPacket);
      if (joined) {
        try { socket.dropMembership(PSN_MULTICAST_ADDRESS, address); } catch { /* closing also drops membership */ }
      }
      closePromise = new Promise(resolve => {
        const closed = () => {
          socket.off('error', fail);
          resolve();
        };
        try { socket.close(closed); } catch { closed(); }
      });
    }
    return closePromise;
  }

  try {
    const localPort = await new Promise((resolve, reject) => {
      rejectBind = reject;
      socket.on('error', fail);
      socket.on('message', onPacket);
      // Multicast datagrams target the group, so bind wildcard and join on the chosen interface.
      socket.bind({ port, address: multicast ? '0.0.0.0' : address, exclusive: true }, () => {
        try {
          if (multicast) {
            socket.addMembership(PSN_MULTICAST_ADDRESS, address);
            joined = true;
          }
          const boundPort = socket.address().port;
          listening = true;
          resolve(boundPort);
        } catch (error) { reject(error); }
      });
    });
    return { port: localPort, release };
  } catch (error) {
    await release();
    throw error;
  }
}

function createPsnInput({
  decodePacket, maxPacketBytes, listInterfaces, isRestricted = () => false,
  acquire = acquirePsnInput, now = () => performance.now(),
  schedule = setInterval, unschedule = clearInterval,
}) {
  let current = null;
  let admissionsClosed = false;
  const lastByWindow = new Map();

  function authorized(event) {
    return isAuthorizedDmxSender(event) && !isRestricted(event.sender.id) &&
      !new URL(event.senderFrame.url).searchParams.has('view') &&
      !new URL(event.sender.getURL()).searchParams.has('view');
  }

  function publish(session, channel, payload) {
    if (!authorized(session.event)) return;
    try { session.event.sender.send(channel, payload); } catch { /* renderer closed */ }
  }

  function status(session, phase, error = null) {
    const update = { authority: session.authority, phase, port: phase === 'listening' ? session.handle.port : null,
      error, anchorMs: session.anchorMs };
    publish(session, 'stageforge:psn-input-status', update);
    return update;
  }

  function receive(session, raw) {
    if (current !== session || session.phase !== 'listening') return;
    const receivedAtMs = now();
    session.dirty = true;
    // Bound decode work even when a UDP burst contains no usable samples.
    if (++session.datagramsThisTick > MAX_DATAGRAMS_PER_TICK) {
      session.droppedCapacity = Math.min(MAX_COUNTER, session.droppedCapacity + 1);
      return;
    }
    if (raw.byteLength > maxPacketBytes || !decodePacket(raw)) {
      session.droppedInvalid = Math.min(MAX_COUNTER, session.droppedInvalid + 1);
      return;
    }
    if (session.packets.length === MAX_BATCH_PACKETS) {
      session.packets.shift();
      session.droppedCapacity = Math.min(MAX_COUNTER, session.droppedCapacity + 1);
    }
    session.packets.push({ data: new Uint8Array(raw), receivedAtMs });
  }

  function tick(session) {
    if (current !== session || session.phase !== 'listening') return;
    if (!authorized(session.event)) { void stopForWindow(session.wcId); return; }
    session.datagramsThisTick = 0;
    // At most one unacknowledged batch and one bounded pending batch per active listener.
    if (!session.dirty || session.inFlight !== null) return;
    const batchId = ++session.batchId;
    const packets = session.packets;
    session.packets = [];
    session.dirty = false;
    session.inFlight = batchId;
    publish(session, 'stageforge:psn-input-batch', { authority: session.authority, batchId, sentAtMs: now(), packets,
      droppedInvalid: session.droppedInvalid, droppedCapacity: session.droppedCapacity });
  }

  async function finish(session, error) {
    try { await session.handle?.release(); } finally {
      if (current === session) current = null;
      status(session, 'off', error);
    }
  }

  function stopForWindow(wcId, error = null) {
    const session = current;
    if (!session || (wcId !== undefined && session.wcId !== wcId)) return Promise.resolve();
    if (session.stopPromise) return session.stopPromise;
    if (session.phase === 'stopping') return session.ready.catch(() => {});
    session.phase = 'stopping';
    if (session.timer !== null) unschedule(session.timer);
    session.packets.length = 0;
    session.inFlight = null;
    status(session, 'stopping');
    session.stopPromise = session.ready.catch(() => {}).then(() => finish(session, error));
    return session.stopPromise;
  }

  function start(event, authority, config) {
    if (admissionsClosed) throw new Error('StageForge is closing.');
    const { address, port, multicast } = validatePsnConfig(config, listInterfaces());
    const wcId = event.sender.id;
    if (current?.wcId === wcId && sameAuthority(current.authority, authority) && current.phase !== 'stopping' &&
        current.address === address && current.port === port && current.multicast === multicast) return current.ready;
    const prior = lastByWindow.get(wcId);
    if (prior && (prior.revision !== authority.revision || prior.generation >= authority.generation)) {
      throw new Error('Stale PSN input request. Start again from the current show.');
    }
    if (current) throw new Error('PSN input is busy in another attempt or window.');
    const session = {
      event, authority, wcId, address, port, multicast, anchorMs: now(), phase: 'starting', timer: null,
      handle: null, ready: null, stopPromise: null, packets: [], inFlight: null, batchId: 0,
      dirty: false, datagramsThisTick: 0, droppedInvalid: 0, droppedCapacity: 0,
    };
    current = session;
    lastByWindow.set(wcId, authority);
    session.ready = Promise.resolve().then(async () => {
      try {
        if (session.phase !== 'starting' || !authorized(event) || admissionsClosed) {
          throw new Error('PSN startup was cancelled.');
        }
        session.handle = await acquire(raw => receive(session, raw), {
          port, address, multicast,
          onError: () => { if (current === session) void stopForWindow(wcId, 'PSN receive socket failed.'); },
        });
      } catch (error) {
        if (session.phase === 'stopping') throw error;
        session.phase = 'stopping';
        const message = 'Could not open the PSN receive socket on the selected interface and port.';
        await finish(session, message);
        throw new Error(message);
      }
      if (session.phase !== 'starting' || !authorized(event) || admissionsClosed) {
        if (session.phase === 'starting') {
          session.phase = 'stopping';
          await finish(session, null);
        }
        throw new Error('PSN startup was cancelled.');
      }
      session.phase = 'listening';
      session.timer = schedule(() => tick(session), INPUT_TICK_MS);
      session.timer?.unref?.();
      return status(session, 'listening');
    });
    status(session, 'starting');
    return session.ready;
  }

  async function onControl(event, command) {
    if (!authorized(event)) throw new Error('PSN input requires an authorized desktop editor.');
    if (exact(command, ['type']) && command.type === 'listInterfaces') {
      return listInterfaces().filter(localInterface).map(({ name, address }) => ({ name, address }));
    }
    if (!isDmxAuthority(command?.authority)) throw new Error('Invalid PSN input authority.');
    const { authority } = command;
    const wcId = event.sender.id;
    if (exact(command, ['type', 'authority', 'config']) && command.type === 'start') {
      return start(event, authority, command.config);
    }
    if (!exact(command, ['type', 'authority'])) throw new Error('Invalid PSN input command.');
    const ownsSession = current?.wcId === wcId && sameAuthority(current.authority, authority);
    const prior = lastByWindow.get(wcId);
    if (command.type === 'stop' && (ownsSession || sameAuthority(prior, authority))) {
      if (ownsSession) await stopForWindow(wcId);
      return true;
    }
    if (command.type === 'document') {
      if (prior && authority.generation <= prior.generation) {
        if (sameAuthority(prior, authority) && !ownsSession) return true;
        throw new Error('Stale PSN document change.');
      }
      lastByWindow.set(wcId, authority);
      await stopForWindow(wcId);
      return true;
    }
    throw new Error('Invalid or stale PSN input command.');
  }

  function onAck(event, ack) {
    const session = current;
    if (!session || session.phase !== 'listening' || !authorized(event) || session.wcId !== event.sender.id ||
        !exact(ack, ['authority', 'batchId']) || !isDmxAuthority(ack.authority) || !sameAuthority(session.authority, ack.authority) ||
        !Number.isSafeInteger(ack.batchId) || ack.batchId !== session.inFlight) return false;
    session.inFlight = null;
    return true;
  }

  function forgetWindow(wcId) {
    lastByWindow.delete(wcId);
    return stopForWindow(wcId);
  }

  return { onControl, onAck, stopForWindow, forgetWindow,
    closeAdmissions: () => { admissionsClosed = true; }, get active() { return current !== null; } };
}

module.exports = { createPsnInput, acquirePsnInput, validatePsnConfig, PSN_PORT, PSN_MULTICAST_ADDRESS };
