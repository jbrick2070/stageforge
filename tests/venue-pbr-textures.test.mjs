import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import test, { after } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

const server = await createServer({
  configFile: false,
  logLevel: 'silent',
  server: { middlewareMode: true, watch: null },
});
after(() => server.close());

function withFakeBrowser(pathname, fn) {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  globalThis.window = { location: { href: `http://127.0.0.1:5173${pathname}`, pathname }, innerWidth: 1280 };
  globalThis.document = {
    baseURI: `http://127.0.0.1:5173${pathname}`,
    createElement: () => ({ width: 0, height: 0, getContext: () => null }),
  };
  try {
    return fn();
  } finally {
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
}

function makeFakeTex(r = 128) {
  return new THREE.DataTexture(new Uint8Array([r, r, 255, 255]), 1, 1);
}

const pbrMod = await server.ssrLoadModule('/src/engine/venuePbrTextures.ts');
const geoMod = await server.ssrLoadModule('/src/engine/geometryBuilders.ts');
const shellMod = await server.ssrLoadModule('/src/engine/venueShellMesh.ts');
const batcherMod = await server.ssrLoadModule('/src/engine/renderBatcher.ts');
const audienceSceneMod = await server.ssrLoadModule('/src/xr/audienceScene.ts');
const lagoonMod = await server.ssrLoadModule('/src/spectacle/venue/lagoonVenue.ts');
const lagoonShowMod = await server.ssrLoadModule('/src/spectacle/shows/lagoonNocturne/lagoonShow.ts');

  test('all 13 StageForge venue/scenery PBR triplets exist as valid WebP assets within the Quest-safe budget', () => {
    const dir = join(process.cwd(), 'public', 'textures', 'venue');
    const specs = Object.values(pbrMod.VENUE_PBR_SPECS);
    assert.equal(specs.length, 13);

    let totalBytes = 0;
    let albedoBytes = 0;
    for (const spec of specs) {
      for (const file of [spec.albedoFile, spec.normalFile, spec.ormFile]) {
        const full = join(dir, file);
        assert.equal(existsSync(full), true, `Missing texture file: ${full}`);
        const size = statSync(full).size;
        assert.ok(size > 1_000, `Expected non-empty WebP: ${file} (${size} B)`);
        const header = readFileSync(full).subarray(0, 12);
        assert.equal(header.subarray(0, 4).toString('ascii'), 'RIFF', `Invalid RIFF header: ${file}`);
        assert.equal(header.subarray(8, 12).toString('ascii'), 'WEBP', `Invalid WEBP signature: ${file}`);
        totalBytes += size;
        if (file === spec.albedoFile) albedoBytes += size;
      }
    }
    assert.ok(
      totalBytes <= 2_100_000,
      `Packed venue PBR pack should stay compact (got ${totalBytes} B)`,
    );
    assert.ok(
      albedoBytes <= 800_000,
      `XR albedo-only precache subset should stay under 800 KB (got ${albedoBytes} B)`,
    );
  });

  test('resolveVenuePbrUrl handles root, GitHub Pages /stageforge/, relative desktop ./, and file:// bases', () => {
    assert.equal(
      pbrMod.resolveVenuePbrUrl('fox-plaster-albedo.webp', '/', 'http://127.0.0.1:5173/xr-show.html'),
      'http://127.0.0.1:5173/textures/venue/fox-plaster-albedo.webp',
    );
    assert.equal(
      pbrMod.resolveVenuePbrUrl('fox-velvet-normal.webp', '/stageforge/', 'https://jbrick2070.github.io/stageforge/xr-show.html'),
      'https://jbrick2070.github.io/stageforge/textures/venue/fox-velvet-normal.webp',
    );
    assert.equal(
      pbrMod.resolveVenuePbrUrl('russell-brick-orm.webp', './', 'file:///C:/app/renderer/index.html'),
      'file:///C:/app/renderer/textures/venue/russell-brick-orm.webp',
    );
  });

  test('applyVenuePbrMaterial is a safe no-op in Node SSR and handles full vs albedo-only application', async () => {
    const mat = new THREE.MeshStandardMaterial({ color: 0x2b2627, roughness: 0.92 });
    assert.equal(await pbrMod.applyVenuePbrMaterial(mat, 'fox-plaster'), false);
    assert.equal(mat.map, null);
    assert.equal(mat.normalMap, null);

    const fakeTex = makeFakeTex();
    fakeTex.userData.sharedVenueTexture = true;
    const set = { id: 'fox-plaster', albedo: fakeTex, normal: fakeTex, orm: fakeTex };

    const liveMat = new THREE.MeshStandardMaterial({ color: 0x2b2627, roughness: 0.92 });
    assert.equal(
      pbrMod.applyVenuePbrSetToMaterial(liveMat, set, { colorHex: 0xd8cec2, normalScale: 0.72, aoMapIntensity: 0.6 }),
      true,
    );
    assert.equal(liveMat.map, fakeTex);
    assert.equal(liveMat.normalMap, fakeTex);
    assert.equal(liveMat.roughnessMap, fakeTex);
    assert.equal(liveMat.aoMap, fakeTex);
    assert.equal(liveMat.roughness, 1.0);
    assert.equal(liveMat.normalScale.x, 0.72);
    assert.equal(liveMat.aoMapIntensity, 0.6);
    assert.equal(liveMat.userData.__venuePbrBase.c, 0x2b2627);
    assert.equal(liveMat.userData.__venuePbrBase.r, 0.92);

    const deckMat = new THREE.MeshStandardMaterial({ color: 0x373b40, roughness: 0.55 });
    assert.equal(
      pbrMod.applyVenuePbrSetToMaterial(deckMat, set, { albedoOnly: true, colorHex: 0xffffff, repeat: [6, 3] }),
      true,
    );
    assert.ok(deckMat.map !== null);
    assert.equal(deckMat.roughnessMap, null);
    assert.equal(deckMat.normalMap, null);
    assert.equal(deckMat.roughness, 0.55);

    liveMat.dispose();
    deckMat.dispose();
    mat.dispose();
    pbrMod.disposeVenuePbrCache();
    fakeTex.dispose();
  });

  test('timeout, negative cache TTL, cache-dispose race safety, and material reuse after dispose', async () => {
    try {
      // 1. Offline / 404 failure: negative cache suppresses repeated fetches and preserves fallback color.
      let fetches = 0;
      pbrMod.setVenuePbrTestHooks({
        bypassBrowserCheck: true,
        negativeTtlMs: 5_000,
        timeoutMs: 200,
        loader: async () => {
          fetches++;
          return null;
        },
      });
      const mat = new THREE.MeshStandardMaterial({ color: 0x2b2627, roughness: 0.92 });
      assert.equal(await pbrMod.applyVenuePbrMaterial(mat, 'fox-plaster', { colorHex: 0xd8cec2 }), false);
      assert.equal(fetches, 3, 'first failed set tries 3 maps once');
      assert.equal(mat.color.getHex(), 0x2b2627, 'fallback color preserved on error');
      assert.equal(mat.roughness, 0.92, 'fallback roughness preserved on error');
      assert.equal(await pbrMod.applyVenuePbrMaterial(mat, 'fox-plaster', { colorHex: 0xd8cec2 }), false);
      assert.equal(fetches, 3, 'negative cache prevents repeat requests within TTL');
      mat.dispose();
      pbrMod.disposeVenuePbrCache();

      // 2. Stalled connection times out cleanly without hanging.
      pbrMod.setVenuePbrTestHooks({
        bypassBrowserCheck: true,
        timeoutMs: 35,
        negativeTtlMs: 5_000,
        loader: () => new Promise(() => { /* never resolves */ }),
      });
      const t0 = Date.now();
      const timedOut = await pbrMod.loadVenuePbrSet('russell-brick');
      assert.equal(timedOut, null);
      assert.ok(Date.now() - t0 < 1_000, 'timeout resolves promptly');
      pbrMod.disposeVenuePbrCache();

      // 3. Disposing the cache mid-flight disposes late textures and does not repopulate cache.
      const resolvers = [];
      const created = [];
      pbrMod.setVenuePbrTestHooks({
        bypassBrowserCheck: true,
        timeoutMs: 5_000,
        loader: () => new Promise((resolve) => resolvers.push(resolve)),
      });
      const inFlight = pbrMod.loadVenuePbrSet('club-wood');
      pbrMod.disposeVenuePbrCache();
      for (const resolve of resolvers) {
        const tex = makeFakeTex();
        let disposed = false;
        tex.addEventListener('dispose', () => { disposed = true; });
        created.push(() => disposed);
        resolve(tex);
      }
      assert.equal(await inFlight, null);
      assert.ok(created.every((fn) => fn()), 'late textures from pre-dispose generation are disposed');
      pbrMod.disposeVenuePbrCache();

      // 4. Disposing a material mid-flight skips that load, while reusing the material afterwards still works.
      const deferred = [];
      pbrMod.setVenuePbrTestHooks({
        bypassBrowserCheck: true,
        timeoutMs: 5_000,
        loader: () => new Promise((resolve) => deferred.push(resolve)),
      });
      const reusable = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.85 });
      const firstApply = pbrMod.applyVenuePbrMaterial(reusable, 'bar-slate', { colorHex: 0x70747c });
      reusable.dispose();
      for (const resolve of deferred) resolve(makeFakeTex());
      assert.equal(await firstApply, false, 'in-flight load aborted when material was disposed');
      assert.equal(reusable.map, null);
      assert.equal(await pbrMod.applyVenuePbrMaterial(reusable, 'bar-slate', { colorHex: 0x70747c }), true,
        'reusing a material after dispose is not permanently locked out');
      assert.ok(reusable.map !== null);
      reusable.dispose();
    } finally {
      pbrMod.setVenuePbrTestHooks(null);
      pbrMod.disposeVenuePbrCache();
    }
  });

  test('Lagoon prepare() awaits stone PBR load, honors timeout, and enforces XR albedo-only gate', async () => {
    const doc = lagoonShowMod.buildLagoonNocturneShow().spectacle;
    try {
      // Desktop: prepare() must not settle until stone textures are applied.
      const pendingResolvers = [];
      pbrMod.setVenuePbrTestHooks({
        bypassBrowserCheck: true,
        timeoutMs: 5_000,
        loader: () => new Promise((resolve) => pendingResolvers.push(resolve)),
      });
      const sceneDesk = new THREE.Scene();
      const venueDesk = lagoonMod.createLagoonVenueSystem(sceneDesk);
      let settled = false;
      const prepPromise = venueDesk.prepare(doc, null, { xr: false }).then(() => { settled = true; });
      await new Promise((r) => setTimeout(r, 20));
      assert.equal(settled, false, 'prepare() must wait for lagoon-stone PBR load');
      for (const resolve of pendingResolvers) resolve(makeFakeTex(100));
      await prepPromise;
      assert.equal(settled, true);
      const castleDesk = venueDesk.group.getObjectByName('lagoon-castle-arch');
      const shoreDesk = venueDesk.group.getObjectByName('lagoon-shoreline-berm');
      assert.ok(castleDesk.material.map && castleDesk.material.normalMap && castleDesk.material.roughnessMap && castleDesk.material.aoMap,
        'Desktop Lagoon castle receives full 4-map PBR before prepare() resolves');
      assert.ok(shoreDesk.material.map && shoreDesk.material.normalMap,
        'Desktop Lagoon shore receives full 4-map PBR before prepare() resolves');
      venueDesk.dispose();
      pbrMod.disposeVenuePbrCache();

      // XR: prepare() uses albedo-only (zero normal/ORM maps) and keeps UV only on stone meshes.
      pbrMod.setVenuePbrTestHooks({
        bypassBrowserCheck: true,
        timeoutMs: 5_000,
        loader: async () => makeFakeTex(110),
      });
      const sceneXr = new THREE.Scene();
      const venueXr = lagoonMod.createLagoonVenueSystem(sceneXr);
      await venueXr.prepare(doc, null, { xr: true });
      const castleXr = venueXr.group.getObjectByName('lagoon-castle-arch');
      const bargeXr = venueXr.group.getObjectByName('lagoon-stage-barge');
      assert.ok(castleXr.material.map !== null, 'XR Lagoon stone receives albedo map');
      assert.equal(castleXr.material.normalMap, null, 'XR Lagoon stone skips normalMap');
      assert.equal(castleXr.material.roughnessMap, null, 'XR Lagoon stone skips roughnessMap');
      assert.equal(castleXr.material.aoMap, null, 'XR Lagoon stone skips aoMap');
      assert.equal(bargeXr.geometry.getAttribute('uv'), undefined, 'untextured Lagoon barge omits unnecessary uv attribute');
      venueXr.dispose();
      pbrMod.disposeVenuePbrCache();

      // Timeout case: stalled network resolves prepare() cleanly with fallback color.
      pbrMod.setVenuePbrTestHooks({
        bypassBrowserCheck: true,
        timeoutMs: 30,
        loader: () => new Promise(() => { /* hang */ }),
      });
      const sceneTimeout = new THREE.Scene();
      const venueTimeout = lagoonMod.createLagoonVenueSystem(sceneTimeout);
      await venueTimeout.prepare(doc, null, { xr: false });
      const castleTimeout = venueTimeout.group.getObjectByName('lagoon-castle-arch');
      assert.equal(castleTimeout.material.map, null);
      assert.equal(castleTimeout.material.color.getHex(), 0x353c4d);
      venueTimeout.dispose();
    } finally {
      pbrMod.setVenuePbrTestHooks(null);
      pbrMod.disposeVenuePbrCache();
    }
  });

  test('low-tier phone skips PBR on procedural venues and authored venueShellMesh; XR gates to albedo-only', () => {
    const sampleVenueArch = {
      shell: {
        walls: [
          { id: 'w1', x1: -10, z1: -8, x2: 10, z2: -8, heightM: 8, thicknessM: 0.3, material: 'plaster' },
          { id: 'w2', x1: -10, z1: -8, x2: -10, z2: 12, heightM: 8, thicknessM: 0.3, material: 'acoustic' },
        ],
      },
      drapes: [
        { id: 'd1', x1: -6, z1: -7.5, x2: 6, z2: -7.5, topY: 7.5, bottomY: 0, material: 'commando', color: '#1b1d24' },
        { id: 'd2', x1: -5, z1: -7.2, x2: 5, z2: -7.2, topY: 7.2, bottomY: 0, material: 'cyclorama', color: '#d0d6e4' },
      ],
    };

    // 1. Low-tier Phone Studio (`/` + tier='low'): zero PBR maps on walls, drapes, speakerCabinet, or procedural venue;
    // stageDeck stays albedo-only; total distinct material program keys stay well below 27.
    withFakeBrowser('/', () => {
      const lowMats = geoMod.createSharedMaterials({ tier: 'low', maxAnisotropy: 1 });
      assert.equal(lowMats.stageDeck.userData.renderTier, 'low');
      assert.equal(lowMats.stageDeck.normalMap, null);
      assert.equal(lowMats.stageDeck.roughnessMap, null);
      assert.equal(lowMats.speakerCabinet.map, null);
      assert.equal(lowMats.speakerCabinet.normalMap, null);

      const shellLow = shellMod.buildAuthoredVenueShellGroup(sampleVenueArch, { xr: false, mats: lowMats });
      assert.ok(shellLow);
      const programKeys = new Set();
      const recordMat = (m) => {
        if (!m) return;
        programKeys.add(`${m.type}|${Boolean(m.map)}|${Boolean(m.normalMap)}|${Boolean(m.roughnessMap)}|${Boolean(m.aoMap)}|${Boolean(m.vertexColors)}|${m.side}|${Boolean(m.transparent)}`);
      };
      shellLow.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          const m = o.material;
          assert.equal(m.userData?.venuePbr, undefined, `low-tier authored shell mesh "${o.name}" must not attach venuePbr`);
          assert.equal(m.normalMap ?? null, null, `low-tier authored shell mesh "${o.name}" must not bind normalMap`);
          recordMat(m);
        }
      });
      const theatreLow = geoMod.buildVenueArchitecture('theatre', 0, lowMats, 14, 10, 1.2, undefined, 'low', 'library');
      theatreLow.group.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          const m = o.material;
          assert.equal(m.normalMap ?? null, null, 'low-tier procedural theatre skips normalMap');
          assert.equal(m.roughnessMap ?? null, null, 'low-tier procedural theatre skips roughnessMap');
          recordMat(m);
        }
      });
      for (const m of Object.values(lowMats)) recordMat(m);
      assert.ok(programKeys.size <= 16, `low-tier studio program signature count (${programKeys.size}) stays far under 27 cap`);
      geoMod.disposeSharedMaterials(lowMats);
    });

    // 2. Quest 3S XR (`/xr-show.html` + xr=true): albedo-only on walls/floors/speakers, ZERO normal/ORM maps anywhere.
    withFakeBrowser('/xr-show.html', () => {
      const xrMats = geoMod.createSharedMaterials({ tier: 'high', maxAnisotropy: 4 });
      assert.ok(xrMats.speakerCabinet.map !== null, 'XR speakerCabinet binds albedo stub');
      assert.equal(xrMats.speakerCabinet.normalMap, null, 'XR speakerCabinet skips normalMap');
      assert.equal(xrMats.speakerCabinet.roughnessMap, null, 'XR speakerCabinet skips roughnessMap');

      const shellXr = shellMod.buildAuthoredVenueShellGroup(sampleVenueArch, { xr: true, mats: xrMats });
      assert.ok(shellXr);
      shellXr.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          const m = o.material;
          assert.equal(m.normalMap ?? null, null, `XR shell "${o.name}" skips normalMap`);
          assert.equal(m.roughnessMap ?? null, null, `XR shell "${o.name}" skips roughnessMap`);
          assert.equal(m.aoMap ?? null, null, `XR shell "${o.name}" skips aoMap`);
          if (o.userData.venueShellPart === 'walls') {
            assert.ok(m.map !== null, `XR shell wall "${o.name}" keeps albedo map`);
          }
        }
      });

      const theatreXr = geoMod.buildVenueArchitecture('theatre', 0, xrMats, 14, 10, 1.2, undefined, 'high', 'posed');
      let sawAlbedo = false;
      theatreXr.group.traverse((o) => {
        if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
          const m = o.material;
          assert.equal(m.normalMap, null, 'XR procedural venue skips normalMap');
          assert.equal(m.roughnessMap, null, 'XR procedural venue skips roughnessMap');
          assert.equal(m.aoMap, null, 'XR procedural venue skips aoMap');
          if (m.userData?.venuePbr && m.map) sawAlbedo = true;
        }
      });
      assert.equal(sawAlbedo, true, 'XR procedural venue keeps albedo textures');
      geoMod.disposeSharedMaterials(xrMats);
    });
  });

  test('RenderBatcher PBR merge preserves UVs, bakes target color/roughness, survives PBR load, and invalidates on mutation', () => {
    const scene = new THREE.Scene();
    const root = new THREE.Group();
    const venue = new THREE.Group();
    venue.name = 'Venue';
    root.add(venue);
    scene.add(root);

    const stubA = makeFakeTex(255); stubA.userData.sharedVenueTexture = true;
    const stubN = makeFakeTex(128); stubN.userData.sharedVenueTexture = true;
    const stubO = makeFakeTex(255); stubO.userData.sharedVenueTexture = true;
    const makeMat = (fallbackHex, targetHex) => {
      const m = new THREE.MeshStandardMaterial({
        color: fallbackHex, roughness: 0.9, map: stubA, normalMap: stubN, roughnessMap: stubO, aoMap: stubO,
      });
      m.userData.venuePbr = { p: 'fp', k: 'fp', c: targetHex, r: 1, l: false };
      return m;
    };
    const m1 = makeMat(0x2b2627, 0xd8cec2);
    const m2 = makeMat(0x241c1e, 0xc8b8be);
    const mesh1 = new THREE.Mesh(geoMod.scaleBoxUvs(new THREE.BoxGeometry(4, 3, 1), 2), m1);
    const mesh2 = new THREE.Mesh(geoMod.scaleBoxUvs(new THREE.BoxGeometry(4, 3, 1), 2), m2);
    mesh2.position.x = 5;
    venue.add(mesh1, mesh2);
    scene.updateMatrixWorld(true);

    const batcher = new batcherMod.RenderBatcher(scene);
    batcher.rebuild(root);
    const mergedMesh = batcher.group.children.find((c) => c.name === 'Batch: Venue ConsolidatedSurface');
    assert.ok(mergedMesh, 'PBR venue surfaces merge into one consolidated batch');
    assert.ok(mergedMesh.geometry.getAttribute('uv'), 'merged PBR geometry preserves uv attribute');
    assert.equal(mergedMesh.geometry.getAttribute('uv').itemSize, 2);
    const hiddenMask = (() => { const l = new THREE.Layers(); l.set(batcherMod.BATCH_HIDDEN_LAYER); return l.mask; })();
    assert.equal(mesh1.layers.mask, hiddenMask);
    assert.equal(mesh2.layers.mask, hiddenMask);

    // Baked vertex color comes from venuePbr.c (0xd8cec2), not fallback 0x2b2627.
    const expectedC1 = new THREE.Color(0xd8cec2);
    const colAttr = mergedMesh.geometry.getAttribute('color');
    assert.ok(Math.abs(colAttr.getX(0) - expectedC1.r) < 1e-4);
    assert.equal(mergedMesh.geometry.getAttribute('aVenueSurface').getX(0), 1);

    // Async PBR arrival updating source material to target color/roughness + shared texture must NOT invalidate.
    const realShared = makeFakeTex(200); realShared.userData.sharedVenueTexture = true;
    m1.color.setHex(0xd8cec2);
    m1.roughness = 1;
    m1.map = realShared;
    batcher.sync();
    assert.equal(mesh1.layers.mask, hiddenMask, 'expected PBR target transition preserves consolidated batch');

    // Unexpected color mutation MUST invalidate and release sources back to layer 0.
    m1.color.setHex(0xff0000);
    batcher.sync();
    assert.equal(mesh1.layers.mask, 1, 'unexpected source color mutation invalidates PBR batch');
    assert.equal(mesh2.layers.mask, 1);

    // Re-merge and verify attaching a non-shared map also invalidates.
    m1.color.setHex(0xd8cec2);
    batcher.rebuild(root);
    assert.equal(mesh1.layers.mask, hiddenMask);
    const foreignMap = makeFakeTex(50);
    m2.map = foreignMap;
    batcher.sync();
    assert.equal(mesh2.layers.mask, 1, 'non-shared map mutation invalidates PBR batch');

    batcher.dispose();
    stubA.dispose(); stubN.dispose(); stubO.dispose(); realShared.dispose(); foreignMap.dispose();
  });

  test('RenderBatcher stage merge excludes venuePbr-tagged stage materials both before and after map arrival', () => {
    const scene = new THREE.Scene();
    const root = new THREE.Group();
    const stage = new THREE.Group();
    stage.name = 'Stage';
    root.add(stage);
    scene.add(root);

    const plainA = new THREE.MeshStandardMaterial({ color: 0x333333, roughness: 0.7 });
    const plainB = new THREE.MeshStandardMaterial({ color: 0x444444, roughness: 0.5 });
    const speakerMat = new THREE.MeshStandardMaterial({ color: 0x27292e, roughness: 0.74 });
    speakerMat.userData.venuePbr = { p: 'sp', l: false }; // Tagged BEFORE texture arrives!

    const p1 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), plainA);
    const p2 = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), plainB);
    const spk = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), speakerMat);
    p2.position.x = 3;
    spk.position.x = 6;
    stage.add(p1, p2, spk);
    scene.updateMatrixWorld(true);

    const batcher = new batcherMod.RenderBatcher(scene);
    batcher.rebuild(root, { consolidateStage: true });
    assert.equal(spk.layers.mask, 1, 'venuePbr-tagged stage material is never merged before texture arrives');

    const loadedTex = makeFakeTex(180);
    loadedTex.userData.sharedVenueTexture = true;
    speakerMat.map = loadedTex;
    batcher.rebuild(root, { consolidateStage: true });
    assert.equal(spk.layers.mask, 1, 'venuePbr-tagged stage material stays unmerged after texture arrives');

    batcher.dispose();
    loadedTex.dispose();
  });

  test('scaleBoxUvs and scalePlaneUvs produce physical metric UVs without face stretching', () => {
    const box = geoMod.scaleBoxUvs(new THREE.BoxGeometry(12, 6, 3), 3);
    const uv = box.getAttribute('uv');
    assert.ok(Math.abs(Math.max(uv.getX(0), uv.getX(1), uv.getX(2), uv.getX(3)) - 1) < 1e-5);
    assert.ok(Math.abs(Math.max(uv.getY(0), uv.getY(1), uv.getY(2), uv.getY(3)) - 2) < 1e-5);
    assert.ok(Math.abs(Math.max(uv.getX(16), uv.getX(17), uv.getX(18), uv.getX(19)) - 4) < 1e-5);
    assert.ok(Math.abs(Math.max(uv.getY(16), uv.getY(17), uv.getY(18), uv.getY(19)) - 2) < 1e-5);
    box.dispose();

    const plane = geoMod.scalePlaneUvs(new THREE.PlaneGeometry(140, 140), 4);
    const puv = plane.getAttribute('uv');
    let maxU = 0;
    let maxV = 0;
    for (let i = 0; i < puv.count; i++) {
      maxU = Math.max(maxU, puv.getX(i));
      maxV = Math.max(maxV, puv.getY(i));
    }
    assert.ok(Math.abs(maxU - 35) < 1e-5);
    assert.ok(Math.abs(maxV - 35) < 1e-5);
    plane.dispose();
  });

  test('disposeSharedMaterials skips textures marked sharedVenueTexture while disposing regular maps', () => {
    const mats = geoMod.createSharedMaterials();
    let sharedDisposed = false;
    let localDisposed = false;
    const sharedTex = makeFakeTex(255);
    sharedTex.userData.sharedVenueTexture = true;
    sharedTex.addEventListener('dispose', () => { sharedDisposed = true; });
    const localTex = makeFakeTex(255);
    localTex.addEventListener('dispose', () => { localDisposed = true; });

    mats.stageDeck.map = sharedTex;
    mats.darkSteel.map = localTex;
    geoMod.disposeSharedMaterials(mats);

    assert.equal(sharedDisposed, false);
    assert.equal(localDisposed, true);
    sharedTex.dispose();
  });

  test('failed PBR load on a merged RenderBatcher venue bucket releases back to exact fallback-colored sources', async () => {
    try {
      pbrMod.setVenuePbrTestHooks({
        bypassBrowserCheck: true,
        timeoutMs: 100,
        negativeTtlMs: 1_000,
        loader: async () => null,
      });
      await withFakeBrowser('/', async () => {
        const scene = new THREE.Scene();
        const root = new THREE.Group();
        const venue = new THREE.Group();
        venue.name = 'Venue';
        root.add(venue);
        scene.add(root);

        const stubW = makeFakeTex(255); stubW.userData.sharedVenueTexture = true;
        const stubN = makeFakeTex(128); stubN.userData.sharedVenueTexture = true;
        const makeMat = (fallbackHex, targetHex) => {
          const m = new THREE.MeshStandardMaterial({
            color: fallbackHex, roughness: 0.9, map: stubW, normalMap: stubN, roughnessMap: stubW, aoMap: stubW,
          });
          m.userData.venuePbr = { p: 'fp', k: 'fp', c: targetHex, r: 1, l: false };
          return m;
        };
        const m1 = makeMat(0x2b2627, 0xd8cec2);
        const m2 = makeMat(0x241c1e, 0xc8b8be);
        const mesh1 = new THREE.Mesh(geoMod.scaleBoxUvs(new THREE.BoxGeometry(4, 3, 1), 2), m1);
        const mesh2 = new THREE.Mesh(geoMod.scaleBoxUvs(new THREE.BoxGeometry(4, 3, 1), 2), m2);
        mesh2.position.x = 5;
        venue.add(mesh1, mesh2);
        scene.updateMatrixWorld(true);

        const batcher = new batcherMod.RenderBatcher(scene);
        batcher.rebuild(root);
        // Wait for async failed applyVenuePbrPreset inside mergeSurfaces to mark __pbrFailed.
        await new Promise((r) => setTimeout(r, 40));
        batcher.sync();
        assert.equal(mesh1.layers.mask, 1, 'failed PBR load releases merged batch back to fallback source meshes');
        assert.equal(mesh2.layers.mask, 1);
        assert.equal(m1.color.getHex(), 0x2b2627, 'source retains exact fallback color');
        batcher.dispose();
        stubW.dispose();
        stubN.dispose();
      });
    } finally {
      pbrMod.setVenuePbrTestHooks(null);
      pbrMod.disposeVenuePbrCache();
    }
  });

  test('in-page WebXR (__sfWebXrActive without xr-show pathname) gates venue PBR to albedo-only and presets sharing a bucket key match normal/AO scale', () => {
    // 1. In-page WebXR on `/` (no `xr-show` in URL, `library` presentation) must still pick mode 1 (albedo-only).
    globalThis.__sfWebXrActive = 1;
    try {
      withFakeBrowser('/', () => {
        const mats = geoMod.createSharedMaterials({ tier: 'high', maxAnisotropy: 4 });
        assert.ok(mats.speakerCabinet.map !== null, 'in-page WebXR speakerCabinet keeps albedo');
        assert.equal(mats.speakerCabinet.normalMap, null, 'in-page WebXR speakerCabinet skips normalMap');
        assert.equal(mats.speakerCabinet.roughnessMap, null, 'in-page WebXR speakerCabinet skips roughnessMap');

        const arena = geoMod.buildVenueArchitecture('arena', 0, mats, 14, 10, 1.2, undefined, 'high', 'library');
        let sawAlbedoOnly = false;
        arena.group.traverse((o) => {
          if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
            assert.equal(o.material.normalMap, null, 'in-page WebXR arena skips normalMap');
            assert.equal(o.material.roughnessMap, null, 'in-page WebXR arena skips roughnessMap');
            assert.equal(o.material.aoMap, null, 'in-page WebXR arena skips aoMap');
            if (o.material.userData?.venuePbr?.l === true) sawAlbedoOnly = true;
          }
        });
        assert.equal(sawAlbedoOnly, true, 'in-page WebXR arena tags venue PBR as albedo-only (l=true)');
        geoMod.disposeSharedMaterials(mats);
      });
    } finally {
      delete globalThis.__sfWebXrActive;
    }

    // 2. Every preset pair that shares a RenderBatcher bucket key (`rb`, `fv`, `fc`, `ic`, `cw`) shares identical id, normalScale, and aoMapIntensity.
    const groups = [
      ['cb', 'wb'],
      ['fr', 'fd', 'cv'],
      ['fc', 'ft'],
      ['xf', 'xw', 'af', 'ac', 'aw'],
      ['cf', 'cw'],
    ];
    for (const keys of groups) {
      const base = pbrMod.VENUE_PBR_PRESETS[keys[0]];
      for (const k of keys.slice(1)) {
        const cur = pbrMod.VENUE_PBR_PRESETS[k];
        assert.equal(cur.id, base.id, `group ${keys.join('/')} shares material id`);
        assert.equal(cur.options.normalScale, base.options.normalScale, `group ${keys.join('/')} shares normalScale`);
        assert.equal(cur.options.aoMapIntensity, base.options.aoMapIntensity, `group ${keys.join('/')} shares aoMapIntensity`);
      }
    }
  });

  test('WebXrAudienceScene strips normal/ORM on entry, blocks late-arriving detail maps during XR, and restores real maps on dispose', () => {
    const prevDoc = globalThis.document;
    const noopCtx = {
      clearRect() {}, fillRect() {}, strokeRect() {}, beginPath() {}, roundRect() {}, fill() {}, stroke() {},
      fillText() {}, measureText: () => ({ width: 20 }), save() {}, restore() {},
      fillStyle: '', strokeStyle: '', lineWidth: 1, font: '', textAlign: 'left', textBaseline: 'alphabetic',
    };
    globalThis.document = {
      createElement: () => ({ width: 1024, height: 1024, getContext: () => noopCtx }),
    };
    try {
      const scene = new THREE.Scene();
      const stubA = makeFakeTex(255); stubA.userData.sharedVenueTexture = true;
      const stubN = makeFakeTex(128); stubN.userData.sharedVenueTexture = true;
      const stubO = makeFakeTex(255); stubO.userData.sharedVenueTexture = true;
      const wallMat = new THREE.MeshStandardMaterial({
        color: 0x303030, roughness: 0.9, map: stubA, normalMap: stubN, roughnessMap: stubO, aoMap: stubO,
      });
      wallMat.userData.venuePbr = { p: 'fp', k: 'fp', c: 0xd8cec2, r: 1, l: false };
      scene.add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 1), wallMat));

      const fakeRenderer = {
        xr: {
          getController: () => new THREE.Group(),
          getCamera: () => new THREE.PerspectiveCamera(),
        },
      };
      const fakeSession = { inputSources: [] };
      const fakeRefSpace = {};
      const audience = new audienceSceneMod.WebXrAudienceScene(fakeRenderer, scene, fakeSession, fakeRefSpace, {
        viewpoints: [{ id: 'floor', label: 'Floor', position: [0, 1.6, 10], yaw: 0, blocked: false }],
        eyeMode: 'standing',
        qualityProfile: 'standalone-low',
        actions: {
          goCue() {},
          backCue() {},
          setHaze() {},
          toggleDemo() {},
          toggleMute() {},
          setQualityProfile() {},
          getStatus: () => ({ cueLabel: 'Cue 1', hazeLevel: 0.5, demoPlaying: false, muted: false, preflightLabel: 'Safe', laserLabel: 'Off' }),
          requestExit() {},
        },
      });

      assert.equal(globalThis.__sfWebXrActive, 1, 'WebXrAudienceScene sets __sfWebXrActive');
      assert.equal(wallMat.map, stubA, 'albedo stays bound in WebXR');
      assert.equal(wallMat.normalMap, null, 'normalMap stripped on WebXR entry');
      assert.equal(wallMat.roughnessMap, null, 'roughnessMap stripped on WebXR entry');
      assert.equal(wallMat.aoMap, null, 'aoMap stripped on WebXR entry');

      // Late desktop texture arrival while XR is active must keep normal/ORM null and stash real maps.
      const realA = makeFakeTex(180); realA.userData.sharedVenueTexture = true;
      const realN = makeFakeTex(128); realN.userData.sharedVenueTexture = true;
      const realO = makeFakeTex(210); realO.userData.sharedVenueTexture = true;
      pbrMod.applyVenuePbrSetToMaterial(wallMat, { id: 'fox-plaster', albedo: realA, normal: realN, orm: realO }, {
        colorHex: 0xd8cec2, normalScale: 0.72, aoMapIntensity: 0.6, roughness: 1.0,
      });
      assert.equal(wallMat.map, realA, 'late albedo applies cleanly during XR');
      assert.equal(wallMat.normalMap, null, 'late normalMap blocked during active WebXR');
      assert.equal(wallMat.roughnessMap, null, 'late roughnessMap blocked during active WebXR');
      assert.equal(wallMat.aoMap, null, 'late aoMap blocked during active WebXR');

      // On WebXR exit, real maps loaded during XR restore cleanly (never overwritten by 1x1 stubs!).
      audience.dispose();
      assert.equal(globalThis.__sfWebXrActive, 0, 'dispose decrements __sfWebXrActive back to 0');
      assert.equal(wallMat.normalMap, realN, 'dispose restores real loaded normalMap instead of stub');
      assert.equal(wallMat.roughnessMap, realO, 'dispose restores real loaded ORM instead of stub');
      assert.equal(wallMat.aoMap, realO, 'dispose restores real loaded AO instead of stub');
      assert.equal(wallMat.normalScale.x, 0.72);

      stubA.dispose(); stubN.dispose(); stubO.dispose();
      realA.dispose(); realN.dispose(); realO.dispose();
      wallMat.dispose();
    } finally {
      if (prevDoc === undefined) delete globalThis.document;
      else globalThis.document = prevDoc;
      delete globalThis.__sfWebXrActive;
    }
  });
