import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false, server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom', optimizeDeps: { noDiscovery: true },
});
after(() => server.close());
const { exportStageGlb, stageSnapshot, nameFixtureUnit } = await server.ssrLoadModule('/src/engine/stageGlb.ts');
const { withExportRole } = await server.ssrLoadModule('/src/engine/exportRole.ts');
const { buildPlatformDeck, buildVenueArchitecture, createDjBooth, createSharedMaterials } = await server.ssrLoadModule('/src/engine/geometryBuilders.ts');
const mats = { stageDeck: new THREE.MeshStandardMaterial(), fixtureBody: new THREE.MeshStandardMaterial() };

async function withFileReader(run) {
  const undoFileReader = globalThis.FileReader;
  globalThis.FileReader = class {
    readAsArrayBuffer(blob) {
      blob.arrayBuffer().then(result => {
        this.result = result;
        this.onloadend();
      });
    }
  };
  try {
    return await run();
  } finally {
    globalThis.FileReader = undoFileReader;
  }
}

test('overlapping platforms retain the exact batched surface area and their own names, pivots and dimensions', () => {
  const rig = { name: 'Two levels', venue: 'club', platforms: [
    { id: 'main', name: 'Main deck', x: 0, z: 0, width: 6, depth: 4, height: 1 },
    { id: 'rise', name: 'Riser', x: 1, z: 0, width: 2, depth: 2, height: 2 },
  ] };
  const live = buildPlatformDeck(rig, mats);
  live.userData.kind = 'platforms';
  const scene = stageSnapshot(rig, [live], mats);
  const deck = scene.getObjectByName('Main deck'), riser = scene.getObjectByName('Riser');
  assert.equal(deck.userData.id, 'main');
  assert.deepEqual(riser.userData, { id: 'rise', kind: 'platform', width: 2, depth: 2, height: 2 });
  assert.deepEqual(riser.position.toArray(), [1, 0, 0]);
  const triangles = group => {
    group.updateMatrixWorld(true);
    const result = [];
    const point = new THREE.Vector3();
    group.traverse(child => {
      if (!child.isMesh) return;
      const vertices = child.geometry.getAttribute('position');
      for (let v = 0; v < vertices.count; v += 3) {
        result.push(Array.from({ length: 3 }, (_, i) => point.fromBufferAttribute(vertices, v + i)
          .applyMatrix4(child.matrixWorld).toArray().join(',')).join('|'));
      }
    });
    return result.sort();
  };
  assert.deepEqual(triangles(scene), triangles(live));
  assert.equal(live.children.length, 2);
});

test('static snapshot freezes posed equipment, embeds LED geometry and expands scenic instances without show effects', async () => {
  const rig = { name: 'Hardware', venue: 'club' };
  const truss = new THREE.Group();
  truss.name = 'Moving truss';
  truss.position.set(3, 6, -4);
  truss.rotation.z = 0.3;
  const lens = new THREE.MeshBasicMaterial({ color: new THREE.Color(2, 0.6, 0.2) });
  const fixture = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(), lens), 'stage');
  const group = { type: 'beam', id: 'lights', modelName: 'Moving head', dmxUniverse: 1 };
  nameFixtureUnit(fixture, group, { ordinal: 1, universe: 2, effectiveStart: 9, unitId: 'fixture-2', fixtureId: '102' });
  truss.add(fixture);
  const ray = withExportRole(new THREE.Mesh(new THREE.ConeGeometry(1, 10), new THREE.MeshBasicMaterial()), 'preview');
  ray.name = 'Volumetric beam';
  fixture.add(ray);
  const led = new THREE.Mesh(new THREE.PlaneGeometry(), new THREE.ShaderMaterial({ name: 'LED display',
    uniforms: { uCustomTex: { value: 'private-user-media' } } }));
  withExportRole(led, 'stage');
  led.name = 'LED wall';
  const venue = new THREE.Group();
  venue.userData.kind = 'venue';
  venue.name = 'Venue';
  const architecture = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(), mats.fixtureBody), 'stage');
  const crowd = withExportRole(new THREE.InstancedMesh(architecture.geometry, mats.fixtureBody, 1), 'audience');
  crowd.name = 'Crowd';
  venue.add(architecture, crowd);
  const bulbs = withExportRole(new THREE.InstancedMesh(new THREE.SphereGeometry(), mats.fixtureBody, 2), 'stage');
  bulbs.name = 'Marquee bulbs';
  bulbs.setMatrixAt(0, new THREE.Matrix4().makeTranslation(1, 2, 3));
  bulbs.setMatrixAt(1, new THREE.Matrix4().makeTranslation(4, 5, 6));

  const scene = stageSnapshot(rig, [truss, led, venue, bulbs], mats);
  const cloned = scene.getObjectByName('Moving head 2');
  assert.deepEqual(cloned.userData, { kind: 'beam', groupId: 'lights', model: 'Moving head', unit: 2, dmxUniverse: 2, dmxStartChannel: 9, unitId: 'fixture-2', fixtureId: '102' });
  assert.notEqual(cloned.geometry, fixture.geometry);
  assert.notEqual(cloned.material, fixture.material);
  assert.equal(cloned.material.color.r, 1);
  assert.equal(lens.color.r, 2);
  assert.equal(scene.getObjectByName('Volumetric beam'), undefined);
  assert.equal(scene.getObjectByName('Crowd'), undefined);
  assert.equal(scene.getObjectByName('Venue').children.length, 1);
  assert.equal(scene.getObjectByName('LED wall').material.type, 'MeshStandardMaterial');
  truss.position.y += 10;
  assert.equal(scene.getObjectByName('Moving truss').position.y, 6);
  const details = scene.getObjectByName('Marquee bulbs').children;
  assert.equal(details.length, 2);
  assert.deepEqual(details[1].position.toArray(), [4, 5, 6]);
  assert.equal(details[0].geometry, details[1].geometry);
  assert.equal(fixture.children[0], ray);

  const bytes = await withFileReader(async () =>
    Buffer.from(await (await exportStageGlb(rig, [truss, led, venue, bulbs], mats)).arrayBuffer()));
  const { nodes } = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
  // Captured with the pre-role exporter. Venue architecture is the only addition here.
  const before = ['Moving truss', 'Moving head 2', 'LED wall', 'Marquee bulbs', 'Marquee bulbs 1', 'Marquee bulbs 2'];
  assert.deepEqual(nodes.map(node => node.name),
    [...before.slice(0, 3), 'Venue', 'fixtureBody 1', ...before.slice(3)]);
});

test('untagged renderables fail closed and warn once', () => {
  const root = new THREE.Group();
  root.name = 'Preview container';
  root.userData.note = 'Preview metadata';
  root.add(withExportRole(new THREE.Sprite(), 'preview'),
    withExportRole(new THREE.Mesh(), 'audience'),
    withExportRole(new THREE.Group().add(withExportRole(new THREE.Mesh(), 'stage')), 'performer'),
    new THREE.PointLight(), new THREE.PerspectiveCamera());
  const unknown = new THREE.Mesh(new THREE.BoxGeometry(), mats.fixtureBody);
  unknown.name = 'Unclassified geometry';
  root.add(unknown, new THREE.LineSegments());
  const warnings = [];
  const originalWarn = console.warn;
  console.warn = (...args) => warnings.push(args);
  try {
    for (let i = 0; i < 2; i++) {
      const snapshot = stageSnapshot({ name: 'Stage', venue: 'club' }, [root], mats);
      assert.equal(snapshot.children.length, 0);
    }
  } finally {
    console.warn = originalWarn;
  }
  assert.equal(warnings.length, 1);
  assert.match(warnings[0][0], /without an export role/);
  assert.equal(warnings[0][1], 'PointLight');
});

test('a stage sprite reports that it cannot be represented in glTF', () => {
  const sprite = withExportRole(new THREE.Sprite(), 'stage');
  assert.throws(() => stageSnapshot({ name: 'Stage', venue: 'club' }, [sprite], mats),
    /stage Sprite has no glTF geometry representation/);
});

test('stage GLB retains venue and booth hardware and is byte-identical across audience layouts and promotion', async () => {
  const { detailedHumanShow } = await import('./fixtures/detailed-human-show.mjs');
  const { defaultAudienceCrowd, enableCrowdSettings, resolveCrowdLayout, theatreSeatAnchors } = await server.ssrLoadModule('/src/data/crowdPlacement.ts');
  const { rig: arena, crowd } = await detailedHumanShow();
  const shared = createSharedMaterials({ tier: 'low' });
  const dj = createDjBooth(shared).group;
  dj.name = 'DJ booth';
  const preview = withExportRole(new THREE.Mesh(new THREE.BoxGeometry(), shared.fixtureBody), 'preview');
  preview.name = 'Light preview';
  const { RIG_TEMPLATES } = await server.ssrLoadModule('/src/data/presets.ts');
  const theatre = RIG_TEMPLATES.small_theatre;
  const seated = { ...crowd, placements: theatreSeatAnchors(theatre).slice(0, 2).map((seat, index) => ({
    id: `seated-${index}`, modelId: 'stageforge-human-v2', pose: 'seated', seatId: seat.id, yaw: 180,
  })) };
  await withFileReader(async () => {
    for (const [rig, audience] of [[arena, crowd], [theatre, seated]]) {
      const automatic = defaultAudienceCrowd({ ...rig, audioRig: { ...rig.audioRig, crowdDensity: 0.75 } });
      const configured = enableCrowdSettings(rig, audience);
      configured.settings.totalCount = 48;
      if (rig.venue === 'arena') {
        configured.settings.phonePercent = 10;
        configured.settings.costumePercent = 25;
      }
      assert.equal(resolveCrowdLayout(rig, configured).placed, 48);
      const variants = [[0], [0.6], [0, automatic], [0, audience],
        [0, { ...audience, placements: audience.placements.slice(0, 1) }], [0, configured]];
      const outputs = [];
      for (const [density, layout] of variants) {
        const venue = buildVenueArchitecture(rig.venue, density, shared, rig.stageWidth, rig.stageDepth,
          rig.stageHeight, layout && resolveCrowdLayout(rig, layout), 'low');
        venue.group.name = 'Venue';
        const roots = [venue.group, dj, preview];
        const expectedStageMeshes = roots.flatMap(root => {
          const meshes = [];
          root.traverse(node => { if (node.isMesh && node.userData.exportRole === 'stage') meshes.push(node); });
          return meshes;
        });
        const glb = Buffer.from(await (await exportStageGlb(rig, roots, shared)).arrayBuffer());
        outputs.push(glb);
        const json = JSON.parse(glb.toString('utf8', 20, 20 + glb.readUInt32LE(12)));
        assert.equal(json.nodes.filter(node => node.mesh !== undefined).length, expectedStageMeshes.length);
        assert.ok(json.nodes.some(node => node.name === 'Venue'));
        assert.ok(json.nodes.some(node => node.name === 'DJ booth'));
        assert.ok(!json.nodes.some(node => node.name === 'Light preview'));
        if (layout) {
          const crowdMesh = venue.crowdBatches[0].mesh;
          crowdMesh.setMatrixAt(0, new THREE.Matrix4().makeScale(0, 0, 0));
          const detailed = withExportRole(new THREE.InstancedMesh(preview.geometry, preview.material, 1), 'audience');
          detailed.name = 'Promoted human';
          venue.group.add(detailed);
          outputs.push(Buffer.from(await (await exportStageGlb(rig, roots, shared)).arrayBuffer()));
        }
      }
      for (const bytes of outputs.slice(1)) assert.ok(bytes.equals(outputs[0]));
    }
  });
});

test('GLB image packing is stable across encoder completion orders', async () => {
  const { orderGlbImages } = await server.ssrLoadModule('/src/engine/orderGlbImages.ts');
  function glb(order) {
    const payloads = { mesh: Buffer.from('mesh'), albedo: Buffer.from('rgb'), roughness: Buffer.from('rghn') };
    const views = order.map((key, index) => ({ buffer: 0, byteOffset: index * 4, byteLength: payloads[key].length }));
    const bin = Buffer.alloc(order.length * 4);
    order.forEach((key, index) => payloads[key].copy(bin, index * 4));
    const json = {
      buffers: [{ byteLength: views.at(-1).byteOffset + views.at(-1).byteLength }],
      bufferViews: views,
      accessors: [{ bufferView: order.indexOf('mesh') }],
      images: [{ bufferView: order.indexOf('albedo') }, { bufferView: order.indexOf('roughness') }],
    };
    const encoded = Buffer.from(JSON.stringify(json));
    const jsonChunk = Buffer.alloc(Math.ceil(encoded.length / 4) * 4, 0x20);
    encoded.copy(jsonChunk);
    const header = Buffer.alloc(20);
    header.write('glTF');
    header.writeUInt32LE(2, 4);
    header.writeUInt32LE(28 + jsonChunk.length + order.length * 4, 8);
    header.writeUInt32LE(jsonChunk.length, 12);
    header.write('JSON', 16);
    const binHeader = Buffer.alloc(8);
    binHeader.writeUInt32LE(order.length * 4);
    binHeader.write('BIN\0', 4);
    const bytes = Buffer.concat([header, jsonChunk, binHeader, bin]);
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  }
  async function pack(order) {
    return Buffer.from(await new Blob(orderGlbImages(glb(order))).arrayBuffer());
  }
  const a = await pack(['mesh', 'albedo', 'roughness']);
  const b = await pack(['roughness', 'mesh', 'albedo']);
  assert.ok(a.equals(b));
  const jsonEnd = 20 + a.readUInt32LE(12);
  const json = JSON.parse(a.toString('utf8', 20, jsonEnd));
  assert.equal(json.accessors[0].bufferView, 0);
  assert.deepEqual(json.images.map(image => image.bufferView), [1, 2]);
  assert.equal(json.buffers[0].byteLength, a.readUInt32LE(jsonEnd));
  assert.equal(a.toString('utf8', jsonEnd + 8), 'meshrgb\0rghn');
});
