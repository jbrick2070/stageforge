import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { EventEmitter, once } from 'node:events';
import { readFile } from 'node:fs/promises';
import net from 'node:net';
import { after, test } from 'node:test';
import { strToU8, zipSync } from 'fflate';
import { createServer } from 'vite';
import service from '../desktop/mvr-xchange.cjs';
import * as wire from '../src/interchange/mvr/mvrXchangeProtocol.ts';
import { edgeCrowd, localOrganization } from './support/e2-mvr-xchange-fixture.mjs';

const compiler = await createServer({ configFile: false, appType: 'custom',
  server: { middlewareMode: true, hmr: false, ws: false }, optimizeDeps: { noDiscovery: true } });
after(() => compiler.close());
const { validateMvrXchangeArchive, MAX_MVR_XCHANGE_ENTRIES } = await compiler.ssrLoadModule('/src/interchange/mvr/mvrXchangeArchive.ts');
const { createMvrXchangeProposal, isProposalStale, mvrXchangeProposalBlock, resolveMvrXchangeProposal } =
  await compiler.ssrLoadModule('/src/interchange/mvr/mvrXchangeReview.ts');
const { exportMvr, stageforgeUuid } = await compiler.ssrLoadModule('/src/interchange/mvr/exportMvr.ts');
const { readMvrXchangeArchive } = await compiler.ssrLoadModule('/src/interchange/mvr/archive.ts');
const { makeShowFile, parseShowFile } = await compiler.ssrLoadModule('/src/data/showFile.ts');
const { protectedOrganizationObjectChanged } = await compiler.ssrLoadModule('/src/data/stageOrganization.ts');
const show = parseShowFile(await readFile(new URL('./fixtures/native-authoring-v3.stageforge.show.json', import.meta.url), 'utf8'));

const protocol = { ...wire, validateMvrXchangeArchive };
const { MvrXchangeFrameDecoder, MAX_JSON_BYTES, MAX_MVR_BYTES,
  encodeMvrXchangeHeader, encodeMvrXchangeMessage, encodeMvrXchangeFile } = wire;
const station = '5006a795-7f5d-4bbc-8430-7d35ad78e9ac';
const commit = 'e61b8a60-bd45-41e8-ae36-65f1a1e97daa';
const join = { Type: 'MVR_JOIN', Provider: 'StageForge', StationName: 'First peer', StationUUID: station,
  verMajor: 1, verMinor: 6, Commits: [] };
const announcement = { Type: 'MVR_COMMIT', verMajor: 1, verMinor: 6, FileSize: 3,
  FileUUID: commit, StationUUID: station, ForStationsUUID: [], FileName: 'stage.mvr', Comment: 'Rig revision' };

test('MVR-xchange framing uses the DIN big-endian header and handles fragmentation and coalescing', () => {
  const file = new Uint8Array([0x50, 0x4b, 0x03]);
  const fileFrames = [...encodeMvrXchangeFile(file)];
  assert.equal(Buffer.from(fileFrames[0]).toString('hex'), '000be1ba000000010000000000000001000000010000000000000003');
  const bytes = Buffer.concat([encodeMvrXchangeMessage(join), ...fileFrames, encodeMvrXchangeMessage(announcement)]);
  const expected = [
    { type: 'json', message: join }, { type: 'file', bytes: file }, { type: 'json', message: announcement },
  ];
  const fragmented = new MvrXchangeFrameDecoder();
  const frames = [];
  for (const byte of bytes) fragmented.read(Uint8Array.of(byte), frame => frames.push(frame));
  assert.deepEqual(frames, expected);
  fragmented.finish();
  const coalesced = new MvrXchangeFrameDecoder();
  assert.deepEqual(coalesced.push(bytes), expected);
  coalesced.finish();
  assert.equal(fileFrames[1].buffer, file.buffer, 'outgoing payload chunks are views');
});

test('binary limits and frame type are checked before admitting a file or buffering a payload', () => {
  for (const [offset, value, expected] of [
    [0, 0x4d565200, /magic/i], [4, 2, /version/i], [8, 1, /numbering/i], [12, 2, /numbering/i], [16, 2, /type/i],
  ]) {
    const header = encodeMvrXchangeHeader(1, 1);
    new DataView(header.buffer).setUint32(offset, value);
    const decoder = new MvrXchangeFrameDecoder({ admitFile: assert.fail });
    assert.throws(() => decoder.push(header), expected);
    assert.throws(() => decoder.push(header), /decoder is closed/i);
  }
  for (const [type, size] of [[0, BigInt(MAX_JSON_BYTES + 1)], [1, BigInt(MAX_MVR_BYTES + 1)], [1, (1n << 64n) - 1n]]) {
    const header = encodeMvrXchangeHeader(type, 1);
    new DataView(header.buffer).setBigUint64(20, size);
    const decoder = new MvrXchangeFrameDecoder({ admitFile: assert.fail });
    assert.deepEqual(decoder.push(header.subarray(0, 27)), []);
    assert.throws(() => decoder.push(header.subarray(27)), /payload length.*byte limit/i);
  }
  const decoder = new MvrXchangeFrameDecoder({ admitFile: length => { assert.equal(length, 3); return false; } });
  assert.deepEqual(decoder.push(encodeMvrXchangeHeader(1, 3)), []);
  assert.throws(() => decoder.finish(), /incomplete/i);
  assert.deepEqual(decoder.push(Uint8Array.of(1, 2, 3)), [{ type: 'file', bytes: null }]);
  decoder.finish();
});

test('invalid UTF-8, deeply nested JSON, and oversized offered sizes are refused', () => {
  for (const body of [Buffer.from([0xff]), Buffer.from('{"other":' + '['.repeat(20) + '0' + ']'.repeat(20) + '}')]) {
    const packet = Buffer.concat([encodeMvrXchangeHeader(0, body.length), body]);
    assert.throws(() => new MvrXchangeFrameDecoder().push(packet), /JSON payload/i);
  }
  assert.throws(() => encodeMvrXchangeMessage({ ...announcement, FileSize: MAX_MVR_BYTES + 1 }), /numeric field/i);
});

const loopback = '127.0.0.1';
const config = { address: loopback, port: 0 };
const session = { revision: 'first-show', generation: 1 };

function peer(id) {
  const bus = new EventEmitter();
  const events = [];
  const frame = { url: 'stageforge://app/?probe' };
  const event = { senderFrame: frame, sender: { id, mainFrame: frame, getURL: () => frame.url, isDestroyed: () => false,
    send(channel, data) {
      assert.equal(channel, 'stageforge:mvr-xchange-event');
      events.push(data);
      bus.emit('data', data);
    },
  } };
  const exchange = service.createMvrXchange({ protocol, listInterfaces: () => [{ name: 'Loopback', address: loopback, internal: true }] });
  return {
    exchange, events, bus, frame,
    control: command => exchange.onControl(event, { authority: session, ...command }),
    wait: async predicate => {
      const previous = events.find(predicate);
      if (previous) return previous;
      const signal = AbortSignal.timeout(5000);
      while (true) {
        const [next] = await once(bus, 'data', { signal });
        if (predicate(next)) return next;
      }
    },
  };
}

const transfer = (offer, transferId) => ({ peerSessionId: offer.peerSessionId, commitUuid: offer.commitUuid, transferId });

test('two localhost TCP peers join, announce, explicitly request, cancel mid-file, retry and close', { timeout: 15_000 }, async () => {
  const first = peer(1);
  const second = peer(2);
  const bytes = zipSync({ 'GeneralSceneDescription.xml': strToU8('<GeneralSceneDescription/>'),
    'geometry.glb': new Uint8Array(8 * 1024 * 1024) }, { level: 0 });
  try {
    const [{ port }, secondSession] = await Promise.all([first.control({ type: 'start', config }), second.control({ type: 'start', config })]);
    assert.ok(port > 0 && secondSession.port > 0 && port !== secondSession.port);
    await second.control({ type: 'connect', host: loopback, port });
    assert.equal((await first.wait(event => event.type === 'peer')).connected, true);
    assert.equal((await second.wait(event => event.type === 'peer')).connected, true);
    await first.control({ type: 'offer', fileName: 'stage.mvr', comment: 'New truss', bytes });
    const offer = await second.wait(event => event.type === 'offer');
    assert.equal(offer.comment, 'New truss');
    assert.equal(offer.fileSize, bytes.length);
    assert.equal(second.events.some(event => event.type === 'transfer'), false);

    const firstRequest = transfer(offer, randomUUID());
    second.bus.on('data', function cancelAfterBytes(event) {
      if (event.transferId !== firstRequest.transferId || !event.receivedBytes) return;
      assert.ok(event.receivedBytes < offer.fileSize, 'transfer is still in progress at cancellation');
      second.bus.off('data', cancelAfterBytes);
      void second.control({ type: 'cancel', ...firstRequest });
    });
    await second.control({ type: 'request', ...firstRequest });
    await second.wait(event => event.transferId === firstRequest.transferId && event.phase === 'cancelled');

    const retry = transfer(offer, randomUUID());
    await second.control({ type: 'request', ...retry });
    const result = await second.wait(event => event.transferId === retry.transferId && ['failed', 'received'].includes(event.phase));
    assert.equal(result.phase, 'received', result.error);
    assert.deepEqual(result.bytes, bytes);
    assert.equal(result.digestSha256, createHash('sha256').update(bytes).digest('hex'));
    assert.equal(second.events.some(event => event.transferId === firstRequest.transferId && event.phase === 'received'), false);
    await assert.rejects(second.control({ type: 'request', ...firstRequest }), /current.*transfer/i);
    assert.equal(await second.control({ type: 'ack', ...firstRequest }), false);
    assert.equal(await second.control({ type: 'ack', ...retry }), true);

    await first.control({ type: 'stop' });
    await second.wait(event => event.type === 'peer' && !event.connected);
    await second.control({ type: 'document', authority: { revision: session.revision, generation: 2 } });
    assert.equal(first.exchange.active, false);
    assert.equal(second.exchange.active, false);
    await assert.rejects(second.control({ type: 'start', config }), /stale/i);
    for (const closedPort of [port, secondSession.port]) {
      const socket = net.createConnection({ host: loopback, port: closedPort });
      await assert.rejects(once(socket, 'connect'), { code: 'ECONNREFUSED' });
    }
  } finally {
    await Promise.all([first.exchange.stopForWindow(), second.exchange.stopForWindow()]);
  }
});

test('TCP closes malformed peers without exposing bytes and drains a cancelled pending bind', { timeout: 10_000 }, async () => {
  const endpoint = peer(3);
  try {
    const pending = endpoint.control({ type: 'start', config });
    const invalidated = endpoint.control({ type: 'document', authority: { ...session, generation: 2 } });
    await assert.rejects(pending, /cancelled/i);
    await invalidated;
    assert.equal(endpoint.exchange.active, false);

    const authority = { revision: 'second-show', generation: 3 };
    const { port } = await endpoint.control({ type: 'start', config, authority });
    const socket = net.createConnection({ host: loopback, port });
    socket.on('error', () => {});
    await once(socket, 'connect');
    const closed = new Promise(resolve => socket.once('close', resolve));
    const header = encodeMvrXchangeHeader(1, 1);
    new DataView(header.buffer).setBigUint64(20, BigInt(MAX_MVR_BYTES + 1));
    socket.write(header);
    await closed;
    assert.equal(endpoint.events.some(event => event.type === 'offer' || event.type === 'transfer'), false);

    endpoint.frame.url = 'stageforge://app/?view';
    await assert.rejects(endpoint.control({ type: 'start', config, authority }), /authorized desktop editor/i);
  } finally {
    await endpoint.exchange.stopForWindow();
  }
});

const showId = 'rehearsal-desk';
const localDocumentRevision = 7;
const peerSessionId = 'loopback-peer';
const commitUuid = 'DEADBEEF-0000-4000-8000-000000000001';

const sourceFor = bytes => ({
  showId, localDocumentRevision, peerSessionId, commitUuid,
  fileName: 'rehearsal-rig.mvr', comment: 'My latest revision', fileSize: bytes.byteLength,
});
const freshShow = () => structuredClone(show);
const accept = (proposal, remaps = {}) => resolveMvrXchangeProposal(proposal, showId, localDocumentRevision, remaps);

test('a clean StageForge commit always produces an unapplied review and saves with local cues, take and media', async () => {
  const local = freshShow();
  const remote = freshShow();
  remote.rig.trussPods[0].x += 1;
  remote.rig.audioRig.crowdDensity = 0.05;
  remote.rig.venue = 'warehouse';
  remote.stage.screenEvents = [];
  const bytes = exportMvr(remote.rig, remote.stage, '1');
  const before = JSON.stringify(local);

  const proposal = await createMvrXchangeProposal(bytes, sourceFor(bytes), local);
  assert.equal(proposal.report.source, 'stageforge');
  assert.deepEqual(proposal.report.findings, []);
  assert.match(proposal.digestSha256, /^[\da-f]{64}$/);
  assert.equal(proposal.peerSessionId, peerSessionId);
  assert.equal(proposal.commitUuid, commitUuid);
  assert.equal(proposal.changes.updated > 0, true);
  assert.equal(proposal.changes.matched > 0, true);
  assert.equal(JSON.stringify(local), before);
  assert.equal(isProposalStale(proposal, showId, localDocumentRevision), false);
  assert.equal(isProposalStale(proposal, showId, localDocumentRevision + 1), true);
  assert.equal(isProposalStale(proposal, 'different-show', localDocumentRevision), true);
  assert.throws(() => resolveMvrXchangeProposal(proposal, showId, localDocumentRevision + 1, {}), /stale/i);
  assert.throws(() => resolveMvrXchangeProposal(proposal, 'different-show', localDocumentRevision, {}), /stale/i);
  assert.equal(mvrXchangeProposalBlock(proposal, {}), undefined);

  const accepted = accept(proposal);
  assert.equal(accepted.rig.trussPods[0].x, remote.rig.trussPods[0].x);
  assert.equal(accepted.rig.venue, local.rig.venue);
  assert.equal(accepted.rig.audioRig.crowdDensity, local.rig.audioRig.crowdDensity);
  assert.equal(accepted.cues, local.cues);
  assert.equal(accepted.timeline, local.timeline);
  assert.equal(accepted.stage.screenEvents, local.stage.screenEvents);
  assert.equal(JSON.stringify(local), before);
  const saved = makeShowFile(accepted.rig, accepted.cues, accepted.look, local.activeCueId, local.controls,
    accepted.timeline, local.media, accepted.stage, accepted.interchange, local.crowd);
  const reopened = parseShowFile(JSON.stringify(saved));
  assert.deepEqual(reopened.stage, saved.stage);
  assert.deepEqual(reopened.cues, saved.cues);
  assert.deepEqual(reopened.timeline, saved.timeline);
  assert.deepEqual(reopened.media, local.media);
});

test('Show v20 native and legacy offers preserve the local layers, classes, and memberships', async () => {
  const local = freshShow();
  local.stage.organization = localOrganization(local.rig.trussPods[0].id);
  const before = structuredClone(local);
  const remote = structuredClone(local);
  remote.rig.trussPods[0].x += 1;
  remote.stage.screenEvents = [];
  for (const organization of [remote.stage.organization, undefined]) {
    const stage = { ...remote.stage, organization };
    const bytes = exportMvr(remote.rig, stage, '1');
    const proposal = await createMvrXchangeProposal(bytes, sourceFor(bytes), local);
    assert.equal(proposal.report.source, 'stageforge');
    assert.equal(mvrXchangeProposalBlock(proposal, {}), undefined);
    const next = accept(proposal);
    assert.equal(next.rig.trussPods[0].x, remote.rig.trussPods[0].x);
    assert.deepEqual(next.stage.organization, local.stage.organization);
    const saved = makeShowFile(next.rig, next.cues, next.look, local.activeCueId, local.controls,
      next.timeline, local.media, next.stage, next.interchange);
    assert.equal(saved.version, 20);
    assert.deepEqual(parseShowFile(JSON.stringify(saved)).stage.organization, before.stage.organization);
  }
  assert.deepEqual(local, before);
});

test('E2 carries a local membership across a durable rename and blocks changed organization or lost identity', async () => {
  const local = freshShow();
  local.stage.organization = localOrganization(local.rig.trussPods[0].id);
  const secondaryClassId = stageforgeUuid('Secondary MVR class');
  local.stage.organization.classes.push({ id: secondaryClassId, name: 'Secondary class' });
  local.stage.organization.members[0].classIds.push(secondaryClassId);
  const before = structuredClone(local);
  const remote = freshShow();
  remote.stage.screenEvents = [];
  remote.stage.walls.find(wall => wall.id === 'side-led').id = 'side-renamed';
  const renamed = exportMvr(remote.rig, remote.stage, '1', { mvr: { uuids: { 'wall:side-renamed': stageforgeUuid('wall:side-led') } } });
  const proposal = await createMvrXchangeProposal(renamed, sourceFor(renamed), local);
  assert.deepEqual(accept(proposal).stage.organization.members[1], { ...before.stage.organization.members[1], object: 'wall:side-renamed' });
  const lost = exportMvr(remote.rig, remote.stage, '1');
  const changedStage = { ...local.stage, screenEvents: [], organization: structuredClone(local.stage.organization) };
  changedStage.organization.layers[0].name = 'Remote production rig';
  const changed = exportMvr(remote.rig, changedStage, '1');
  const reorderedStage = { ...changedStage, organization: structuredClone(local.stage.organization) };
  reorderedStage.organization.members[0].classIds.reverse();
  const reordered = exportMvr(remote.rig, reorderedStage, '1');
  for (const [bytes, message] of [
    [lost, /cannot uniquely match a locally organized object/],
    [changed, /conflicts with the local layers/],
    [reordered, /conflicts with the local layers/],
  ]) {
    const blocked = await createMvrXchangeProposal(bytes, sourceFor(bytes), local);
    const finding = blocked.report.findings.find(item => item.code === 'organization-change');
    assert.equal(finding.severity, 'block');
    assert.match(finding.message, message);
    assert.throws(() => accept(blocked), /blocking MVR preflight/);
  }
  assert.deepEqual(local, before);
});

test('the E2 candidate exposes moved protected objects to the organization guard', async () => {
  const local = freshShow();
  local.stage.organization = localOrganization(local.rig.trussPods[0].id);
  const remote = freshShow();
  remote.rig.trussPods[0].x += 1;
  remote.stage.screenEvents = [];
  const bytes = exportMvr(remote.rig, remote.stage, '1');
  const candidate = accept(await createMvrXchangeProposal(bytes, sourceFor(bytes), local));
  const layer = local.stage.organization.layers[0].id;
  const changed = view => protectedOrganizationObjectChanged(local.rig, local.stage, candidate.rig, candidate.stage, view);
  assert.equal(changed({ [layer]: { locked: true } }), true);
  assert.equal(changed({ [layer]: { hidden: true } }), true);
  assert.equal(changed({}), false);
});

test('a smaller remote stage blocks the review and resolver when it would put the local crowd out of bounds', async () => {
  const local = { ...freshShow(), crowd: structuredClone(edgeCrowd) };
  const before = structuredClone(local);
  const remote = freshShow();
  remote.rig.stageWidth = 6;
  remote.rig.platforms.find(deck => deck.id === 'main-deck').width = 6;
  remote.stage.screenEvents = [];
  const bytes = exportMvr(remote.rig, remote.stage, '1');
  const proposal = await createMvrXchangeProposal(bytes, sourceFor(bytes), local);
  assert.equal(proposal.candidate.rig.stageWidth, 6);
  assert.match(mvrXchangeProposalBlock(proposal, {}), /authored crowd does not fit/);
  assert.throws(() => accept(proposal), /authored crowd does not fit/);
  assert.deepEqual(local, before);
});

test('deleted wall, projector and focus references require explicit compatible remaps', async () => {
  const local = freshShow();
  const projectors = local.rig.trussPods[0].fixtures.find(group => group.type === 'laser');
  const deleted = stageforgeUuid('review laser A');
  const survivor = stageforgeUuid('review laser B');
  const substitute = stageforgeUuid('review laser replacement');
  const oldKey = 'unit:' + deleted;
  const survivorKey = 'unit:' + survivor;
  const replacementKey = 'unit:' + substitute;
  projectors.unitOverrides = [{ index: 0, unitId: deleted }, { index: 1, unitId: survivor }];
  const mapping = { id: 'laser-bass', name: 'Bass laser', enabled: true, source: 'bass',
    target: { group: 'laser', param: 'intensity', projectorKey: oldKey },
    amount: 0.4, attackMs: 20, releaseMs: 120, threshold: 0, curve: 'linear',
  };
  const look = {
    ...local.look,
    laser: { ...local.look.laser, projectors: { [oldKey]: { beamCount: 6 }, [survivorKey]: { beamCount: 11 } } },
    audioMap: { mappings: [mapping] },
  };
  local.look = look;
  local.cues[0].state = { ...local.cues[0].state, laser: look.laser, audioMap: look.audioMap };
  local.timeline.events[0].look = { ...local.timeline.events[0].look, audioMap: look.audioMap };

  const remote = structuredClone(local);
  remote.rig.trussPods[0].fixtures.find(group => group.type === 'laser').unitOverrides[0].unitId = substitute;
  const replacement = { ...remote.stage.walls.find(wall => wall.id === 'side-led'), id: 'alternate-side' };
  remote.stage.walls = remote.stage.walls.filter(wall => wall.id !== 'side-led').concat(replacement);
  remote.stage.screenEvents = [];
  remote.rig.platforms = remote.rig.platforms.filter(platform => platform.id !== 'drums');
  const bytes = exportMvr(remote.rig, remote.stage, '1');
  const proposal = await createMvrXchangeProposal(bytes, sourceFor(bytes), local);
  const byKind = Object.fromEntries(proposal.conflicts.map(conflict => [conflict.kind, conflict]));
  assert.deepEqual(Object.keys(byKind).sort(), ['focus', 'projector', 'wall']);
  assert.equal(byKind.projector.target, oldKey);
  assert.equal(byKind.projector.references.some(reference => reference.includes('audio mapping')), true);
  assert.equal(byKind.wall.referenceCount, local.stage.screenEvents.length);
  assert.match(mvrXchangeProposalBlock(proposal, {}), /remap or reject/i);
  assert.throws(() => accept(proposal, {
    [byKind.wall.id]: 'alternate-side', [byKind.focus.id]: 'audience', [byKind.projector.id]: survivorKey,
  }), /different replacement targets/i);
  assert.throws(() => accept(proposal, {
    [byKind.wall.id]: 'main-led', [byKind.focus.id]: 'audience', [byKind.projector.id]: replacementKey,
  }), /missing target/i);

  const accepted = accept(proposal, {
    [byKind.wall.id]: 'alternate-side', [byKind.focus.id]: 'audience', [byKind.projector.id]: replacementKey,
  });
  assert.deepEqual(accepted.stage.screenEvents, local.stage.screenEvents.map(event => ({ ...event, target: 'alternate-side' })));
  assert.equal(accepted.cues[1].state.movingGroups.wash.focusMarkId, 'audience');
  assert.equal(accepted.cues[0].state.laser.projectors[replacementKey].beamCount, 6);
  assert.equal(accepted.cues[0].state.laser.projectors[survivorKey].beamCount, 11);
  assert.deepEqual(accepted.timeline.events[0].look.audioMap.mappings[0],
    { ...mapping, target: { ...mapping.target, projectorKey: replacementKey } });
  assert.equal(accepted.cues[2].screen, local.cues[2].screen);
  const stripLook = ({ look, ...event }) => event;
  assert.deepEqual(accepted.timeline.events.map(stripLook), local.timeline.events.map(stripLook));
  assert.equal(accepted.timeline.events[1].look.movingGroups.wash.focusMarkId, 'audience');
  const saved = makeShowFile(accepted.rig, accepted.cues, accepted.look, local.activeCueId, local.controls,
    accepted.timeline, local.media, accepted.stage, accepted.interchange);
  assert.deepEqual(parseShowFile(JSON.stringify(saved)).stage.screenEvents, accepted.stage.screenEvents);
});

test('identity-matched walls can be renamed, while a revision without a stage cannot discard wall cues', async () => {
  const local = freshShow();
  const remote = freshShow();
  remote.stage.walls.find(wall => wall.id === 'side-led').id = 'side-renamed';
  remote.stage.screenEvents = [];
  const renamed = exportMvr(remote.rig, remote.stage, '1', { mvr: { uuids: { 'wall:side-renamed': stageforgeUuid('wall:side-led') } } });
  const proposal = await createMvrXchangeProposal(renamed, sourceFor(renamed), local);
  assert.deepEqual(proposal.conflicts, []);
  assert.deepEqual(accept(proposal).stage.screenEvents.map(event => event.target), local.stage.screenEvents.map(() => 'side-renamed'));

  const withoutStage = exportMvr(local.rig, undefined, '1');
  const missingStage = await createMvrXchangeProposal(withoutStage, sourceFor(withoutStage), local);
  assert.deepEqual(missingStage.conflicts.find(conflict => conflict.kind === 'wall').options, []);
  assert.throws(() => accept(missingStage), /remap or reject/i);
  assert.equal(local.stage.screenEvents[1].name, 'guest-surface.mp4');
});

test('remote archives validate entry caps, stored checksums and text size before preflight can touch a desk', async () => {
  const local = freshShow();
  const before = JSON.stringify(local);
  const bytes = exportMvr(local.rig, local.stage, '1');
  const indexed = validateMvrXchangeArchive(bytes);
  const stored = indexed.get('stageforge_show.json');
  const changed = Uint8Array.from(bytes);
  changed[stored.start + 5] ^= 1;
  await assert.rejects(() => createMvrXchangeProposal(changed, sourceFor(changed), local), /checksum/i);
  await assert.rejects(() => createMvrXchangeProposal(bytes, { ...sourceFor(bytes), digestSha256: '0'.repeat(64) }, local), /SHA-256/i);
  await assert.rejects(() => createMvrXchangeProposal(bytes, { ...sourceFor(bytes), fileSize: bytes.length - 1 }, local), /transfer size/i);

  const crowded = Object.fromEntries(Array.from({ length: MAX_MVR_XCHANGE_ENTRIES }, (_, i) => [`mesh-${i}.glb`, new Uint8Array(0)]));
  crowded['GeneralSceneDescription.xml'] = strToU8('Scene');
  assert.throws(() => validateMvrXchangeArchive(zipSync(crowded)), /too many entries/i);
  const largeText = zipSync({ 'GeneralSceneDescription.xml': new Uint8Array(8 * 1024 * 1024 + 1) });
  assert.throws(() => validateMvrXchangeArchive(largeText), /expanded size/i);
  const duplicate = zipSync({ 'GeneralSceneDescription.xml': strToU8('Scene'), 'generalscenedescription.xml': strToU8('Scene') });
  assert.throws(() => readMvrXchangeArchive(duplicate), /duplicate/i);
  assert.equal(JSON.stringify(local), before);
});
