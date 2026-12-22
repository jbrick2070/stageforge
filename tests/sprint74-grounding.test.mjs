import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createServer } from 'vite';
import * as THREE from 'three';

let vite, signalTower, presets, equipment, fixturePlacement, stageDesign, grounding, beamDecks, surfaceLighting, optics;

before(async () => {
  vite = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, logLevel: 'error' });
  [
    { SIGNAL_TOWER: signalTower }, { RIG_TEMPLATES: presets }, equipment, fixturePlacement, stageDesign,
    grounding, beamDecks, surfaceLighting, optics,
  ] = await Promise.all([
    '/src/data/signalTower.ts', '/src/data/presets.ts', '/src/data/stageEquipment.ts',
    '/src/data/fixturePlacement.ts', '/src/data/stageDesign.ts', '/src/engine/venueGrounding.ts',
    '/src/engine/beamDecks.ts', '/src/engine/surfaceLighting.ts', '/src/engine/concertOpticsDirector.ts',
  ].map(path => vite.ssrLoadModule(path)));
});

after(() => vite?.close());

test('Signal Tower contact pads follow booth, apron wedges, bottom subs, and floor FX', () => {
  const pads = grounding.contactShadowPlacements(signalTower);
  const expectPad = (x, y, z) => assert.ok(pads.some(p =>
    p.x === x && p.z === z && Math.abs(p.supportY - y - 0.004) < 1e-6), `no pad at ${x}, ${y}, ${z}`);
  expectPad(0, 2.25, equipment.DJ_BOOTH_Z);
  const monitors = equipment.monitorPositions(signalTower);
  assert.ok(monitors.some(monitor => monitor.y === 1.5));
  for (const { x, y, z } of monitors) expectPad(x, y, z);
  for (const { x, supportY, z, level } of equipment.subwooferPositions(signalTower)) {
    if (level === 0) expectPad(x, supportY, z);
  }
  for (const fx of signalTower.floorFx) {
    for (let i = 0; i < fx.count; i++) {
      const { x, y, z } = fixturePlacement.floorFixturePose(signalTower, fx, i);
      expectPad(x, y, z);
    }
  }
  assert.ok(pads.every(({ x, z, supportY }) =>
    Math.abs(supportY - stageDesign.stageSurfaceHeight(signalTower, x, z) - 0.004) < 1e-6));
  assert.ok(pads.some(({ z, supportY }) => z > 6 && z < 6.3 && supportY === 0.004), 'apron skirt sits on the venue floor');
});

test('legacy contact pads use the centered deck, honor equipment toggles and fit the live instance capacity', () => {
  const arena = presets.blank_stage;
  const rig = {
    ...arena, stageWidth: 20, stageDepth: 10, stageHeight: 1.25, platforms: undefined, floorFx: [],
    audioRig: { ...arena.audioRig, monitorCount: 2, djBooth: true, subWall: false },
  };
  const pads = grounding.contactShadowPlacements(rig);
  assert.equal(pads.filter(p => p.supportY === 1.254).length, 3);
  assert.ok(pads.some(p => p.z === 5.24 && p.supportY === 0.004));
  const empty = { ...rig, platforms: [], audioRig: { ...rig.audioRig, monitorCount: 0, djBooth: false } };
  assert.deepEqual(grounding.contactShadowPlacements(empty), []);

  const scene = new THREE.Scene();
  const batch = new grounding.ContactShadowSystem(scene, 2);
  try {
    assert.equal(batch.rebuildFromRig(rig, true), 2);
    assert.equal(batch.mesh.geometry.instanceCount, 2);
    assert.ok(Math.abs(batch.mesh.geometry.getAttribute('shadowCenter').getY(0) - 1.254) < 1e-6);
    assert.equal(batch.rebuildFromRig(rig, false), 0);
    assert.equal(batch.mesh.visible, false);
  } finally {
    batch.dispose();
  }
});

test('a pad spans a level seam and stays within the supported part of a split deck', () => {
  const { audioRig } = signalTower;
  const left = { id: 'left', name: 'Left', x: -3, z: 0, width: 6, depth: 6, height: 1.5 };
  const right = { id: 'right', name: 'Right', x: 3, z: 0.4, width: 6, depth: 4, height: 1.5 };
  const rig = { ...signalTower, audioRig: { ...audioRig, djBooth: true }, platforms: [left, right] };
  const [booth] = grounding.contactShadowPlacements(rig, 1);
  assert.equal(booth.x, 0);
  assert.equal(booth.supportY, 1.504);
  assert.equal(booth.halfWidthX, 2.15);
  assert.equal(booth.halfDepthZ, 1);

  // Leave a 0.1 m gap between the deck under the booth and the other section.
  const split = { ...rig, platforms: [{ ...left, x: -2.7 }, { ...right, x: 3.4 }] };
  const [clipped] = grounding.contactShadowPlacements(split, 1);
  assert.equal(clipped.x, 0);
  assert.ok(Math.abs(clipped.halfWidthX - 0.3) < 1e-6);
});

test('authored grounding swaps synchronously to the existing layout during XR and restores on exit', async () => {
  const scene = new THREE.Scene();
  let xrLease = false;
  const director = new optics.ConcertOpticsDirector({
    scene, mats: {}, renderer: { xr: { isPresenting: false } },
    getCurrentRig: () => signalTower, isDisposed: () => false,
    hasWebXrLease: () => xrLease, useLegacyContactLayout: () => xrLease,
  });
  try {
    await director.setVenueGroundingEnabled(true);
    const shadows = scene.getObjectByName('Analytic contact shadows');
    const centers = shadows.geometry.getAttribute('shadowCenter');
    const studioCount = shadows.geometry.instanceCount;
    assert.ok(Math.abs(centers.getY(0) - 2.254) < 1e-6, 'Studio booth pad uses the console island');
    xrLease = true;
    director.onWebXrEnter();
    assert.equal(shadows.geometry.instanceCount, 49, 'XR retains the original Signal Tower pad count');
    assert.ok(Math.abs(centers.getY(0) - 0.004) < 1e-6, 'XR retains the original first skirt pad');
    xrLease = false;
    director.onWebXrExit();
    assert.equal(shadows.geometry.instanceCount, studioCount);
    assert.ok(Math.abs(centers.getY(0) - 2.254) < 1e-6);
  } finally {
    director.dispose();
  }
  assert.equal(scene.getObjectByName('Analytic contact shadows'), undefined);
});

test('exiting XR restores desktop pads after a pending grounding import was suppressed', async () => {
  const scene = new THREE.Scene();
  let xrLease = false;
  const director = new optics.ConcertOpticsDirector({
    scene, mats: {}, renderer: { xr: { isPresenting: false } },
    getCurrentRig: () => signalTower, isDisposed: () => false,
    hasWebXrLease: () => xrLease, useLegacyContactLayout: () => xrLease,
  });
  try {
    const enabling = director.setDesktopPresetContactGrounding(true);
    xrLease = true;
    director.onWebXrEnter();
    await enabling;
    assert.equal(scene.getObjectByName('Analytic contact shadows'), undefined);
    xrLease = false;
    director.onWebXrExit();
    assert.ok(scene.getObjectByName('Analytic contact shadows').geometry.instanceCount > 0);
  } finally {
    director.dispose();
  }
});

test('beam rectangles retain the six largest tops in Studio and the two largest in XR', () => {
  const { selectBeamDecks } = beamDecks;
  const platforms = [...signalTower.platforms, { id: 'small', x: 40, z: 0, width: 1, depth: 1, height: 6 }];
  const rig = { ...signalTower, platforms };
  const studio = selectBeamDecks(rig, false);
  const xr = selectBeamDecks(rig, true);
  const rects = studio.uDeckRects.value.map(rect => rect.toArray());
  assert.equal(rects.length, 6);
  assert.deepEqual(xr.uDeckRects.value.map(rect => rect.toArray()), rects.slice(0, 2));
  assert.deepEqual(Array.from(xr.uDeckHeights.value), Array.from(new Float32Array([1.8, 2.85])));
  assert.equal(studio.uDeckTop.value, 2.85);
  assert.ok(rects.every(rect => rect[0] < 39.5));
  assert.equal(platforms[6].id, 'small');
  const legacy = selectBeamDecks({ ...rig, platforms: undefined }, false);
  assert.equal(legacy.uDeckRects.value.length, 1);
  assert.deepEqual(legacy.uDeckRects.value[0].toArray(),
    [-rig.stageWidth / 2, -rig.stageDepth / 2, rig.stageWidth / 2, rig.stageDepth / 2]);
  assert.equal(selectBeamDecks({ ...rig, platforms: [] }, false).uDeckRects.value.length, 0);
});

test('proxy targets use the first finite ray hit across levels, with a floor and throw fallback', () => {
  const { computeFixtureProxySpotParams, createMutableFixtureProxySpotParams } = surfaceLighting;
  const decks = beamDecks.selectBeamDecks(signalTower, false);
  const out = createMutableFixtureProxySpotParams();
  const sample = {
    type: 'beam', visible: true, worldX: 0, worldY: 9, worldZ: 0, aimX: 0, aimY: -1, aimZ: 0,
    lensOffsetY: 0.25, opticsLength: 20, opticsFarRadius: 2, fluxRatio: 1, zoomScale: 1,
    previewR: 1, previewG: 1, previewB: 1, previewIntensity: 1, previewMaster: 1,
    previewBlinder: 0, roomGain: 1, blackout: false,
  };
  const hit = changes => {
    computeFixtureProxySpotParams({ ...sample, ...changes }, out, decks);
    return out.targetY;
  };
  assert.ok(Math.abs(hit({ worldX: 6.5 }) - 1.8) < 1e-6);
  assert.equal(hit({}), 2.25);
  assert.equal(hit({ worldZ: 5.4 }), 1.5);
  assert.equal(hit({ worldZ: 8 }), 0);
  assert.equal(hit({ aimY: 1 }), 29.25);
  assert.equal(hit({ opticsLength: 5 }), 3.75);
  // The angled ray reaches the console island first even though its floor endpoint lies outside the island.
  assert.equal(hit({ worldX: -7.2, aimX: 0.8, aimY: -0.6 }), 2.25);
});

test('subs never stand on a runway or apron', async () => {
  const { DETROIT_CONCERT_ACTS, resolveConcertActStage } = await vite.ssrLoadModule('/src/data/concertSetlist.ts');
  const { SPEAKER_PROFILES } = await vite.ssrLoadModule('/src/data/speakerProfiles.ts');

  for (const act of DETROIT_CONCERT_ACTS) {
    const { rig } = resolveConcertActStage(act);
    const subs = equipment.subwooferPositions(rig);
    const expectedCount = rig.audioRig.subWall ? Math.max(2, rig.audioRig.subCount) : 0;
    assert.equal(subs.length, expectedCount, `${act.id}: sub count unchanged`);
    if (!subs.length) continue;

    const sub = SPEAKER_PROFILES[rig.audioRig.speakerProfile ?? 'touring'].sub;
    const decks = stageDesign.getPlatforms(rig).filter(p => p.height > 0.05);
    let leftCount = 0;
    let rightCount = 0;
    for (const sPos of subs) {
      assert.equal(sPos.supportY, 0, `${act.id}: sub at (${sPos.x}, ${sPos.z}) supportY should be 0`);
      assert.ok(
        Math.abs(sPos.x) + sub.width / 2 <= rig.stageWidth / 2 + 1e-6,
        `${act.id}: sub at x=${sPos.x} exceeds stageWidth ${rig.stageWidth}`,
      );
      for (const p of decks) {
        const overlapX = sPos.x + sub.width / 2 > p.x - p.width / 2 + 1e-4 && sPos.x - sub.width / 2 < p.x + p.width / 2 - 1e-4;
        const overlapZ = sPos.z + sub.depth / 2 > p.z - p.depth / 2 + 1e-4 && sPos.z - sub.depth / 2 < p.z + p.depth / 2 - 1e-4;
        assert.ok(!(overlapX && overlapZ), `${act.id}: sub at (${sPos.x}, ${sPos.z}) overlaps platform ${p.id}`);
      }
      if (sPos.x < 0) leftCount++;
      else if (sPos.x > 0) rightCount++;
    }
    if (act.id === 'detroit-act-5' || act.id === 'detroit-act-6') {
      assert.equal(leftCount, rightCount, `${act.id}: equal subs left (${leftCount}) and right (${rightCount}) of centre`);
    }
  }

  for (const [id, rig] of Object.entries(presets)) {
    const subs = equipment.subwooferPositions(rig);
    const bottom = subs.filter(sPos => sPos.level === 0);
    if (!bottom.length) continue;
    const meanX = bottom.reduce((sum, sPos) => sum + sPos.x, 0) / bottom.length;
    assert.ok(Math.abs(meanX) < 1e-6, `RIG_TEMPLATES.${id}: bottom row centred on x=0 (meanX=${meanX})`);
  }
});

test('subwooferPositions handles no-usable-piece fallback, single usable piece, and outside-span platform', async () => {
  const { SPEAKER_PROFILES } = await vite.ssrLoadModule('/src/data/speakerProfiles.ts');
  const base = { ...presets.blank_stage, stageWidth: 12, stageDepth: 8, stageHeight: 1, audioRig: { ...presets.blank_stage.audioRig, subWall: true, subCount: 4 } };
  const sub = SPEAKER_PROFILES[base.audioRig.speakerProfile ?? 'touring'].sub;
  const rowZ = base.stageDepth / 2 + sub.depth / 2 + 0.12;

  // No usable piece: platform spans whole width and reaches into row -> moves row forward
  const fullBlock = { ...base, platforms: [{ id: 'full', name: 'Full', x: 0, z: 2, width: 12, depth: 8, height: 1 }] };
  const pushed = equipment.subwooferPositions(fullBlock);
  assert.equal(pushed.length, 4);
  assert.ok(pushed.every(p => Math.abs(p.z - (6 + sub.depth / 2 + 0.12)) < 1e-6));

  // Single usable piece: platform blocks right half only -> all subs centred on left piece
  const rightBlock = { ...base, platforms: [{ id: 'r', name: 'Right', x: 3, z: 2, width: 6, depth: 8, height: 1 }] };
  const leftOnly = equipment.subwooferPositions(rightBlock);
  assert.equal(leftOnly.length, 4);
  assert.ok(leftOnly.every(p => p.x < 0 && p.supportY === 0));

  // Outside-span platform: clips row Z but outside +/-(W/2 - 0.25) -> exact default result
  const outside = { ...base, platforms: [{ id: 'far', name: 'Far', x: 9, z: rowZ, width: 2, depth: 2, height: 1 }] };
  assert.deepEqual(equipment.subwooferPositions(outside), equipment.subwooferPositions({ ...base, platforms: [] }));
});
