import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createServer } from 'vite';

let vite;
let touringRigsMod;
let presetsMod;
let rigImportMod;
let showFileMod;
let dmxPatchMod;
let equipmentCatalogMod;
let verifiedCatalogMod;
let beamProfileMod;
let concertSetlistMod;
let opticsMod;
let directorMod;

before(async () => {
  vite = await createServer({
    configFile: false,
    root: process.cwd(),
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
    logLevel: 'error',
  });
  touringRigsMod = await vite.ssrLoadModule('/src/data/touringRigs.ts');
  presetsMod = { ...(await vite.ssrLoadModule('/src/data/presets.ts')), ...(await vite.ssrLoadModule('/src/data/showSeed.ts')) };
  rigImportMod = await vite.ssrLoadModule('/src/data/rigImport.ts');
  showFileMod = await vite.ssrLoadModule('/src/data/showFile.ts');
  dmxPatchMod = await vite.ssrLoadModule('/src/data/dmxPatch.ts');
  equipmentCatalogMod = await vite.ssrLoadModule('/src/data/equipmentCatalog.ts');
  verifiedCatalogMod = await vite.ssrLoadModule('/src/data/verifiedFixtureCatalog.ts');
  beamProfileMod = await vite.ssrLoadModule('/src/engine/beamProfileResolver.ts');
  concertSetlistMod = await vite.ssrLoadModule('/src/data/concertSetlist.ts');
  opticsMod = await vite.ssrLoadModule('/src/data/concertOptics.ts');
  directorMod = await vite.ssrLoadModule('/src/engine/concertOpticsDirector.ts');
});

after(async () => {
  if (vite) await vite.close();
});

describe('B5 Commit 1: Catalog-authored Arena Touring Rig & full admission ledger', () => {
  it('registers Arena Touring Rig strictly outside stock RIG_TEMPLATES and leaves canonical Arena untouched', () => {
    const touring = touringRigsMod.TOURING_RIG_TEMPLATES.arena_touring_rig;
    const canonical = presetsMod.RIG_TEMPLATES.arena_mainstage;
    assert.ok(touring, 'arena_touring_rig must exist in TOURING_RIG_TEMPLATES');
    assert.equal(touring.name, 'Arena Touring Rig');
    assert.equal(presetsMod.RIG_TEMPLATES.arena_touring_rig, undefined, 'must not enter stock RIG_TEMPLATES');
    assert.equal(canonical.name, 'Arena World Tour Rig', 'canonical arena_mainstage name untouched');
    assert.equal(canonical.trussPods.length, 5, 'canonical arena_mainstage pod count untouched');
    for (const pod of canonical.trussPods) {
      for (const fx of pod.fixtures) {
        assert.equal(fx.catalogId, undefined, `canonical arena_mainstage fixture ${fx.id} remains legacy v1/v2`);
      }
    }
  });

  it('validates Arena Touring Rig via parseRigJson, showFile v6+, buildDmxPatch (0 conflicts), and catalog channel drift (0 drift)', () => {
    const touring = touringRigsMod.TOURING_RIG_TEMPLATES.arena_touring_rig;
    const parsedRig = rigImportMod.parseRigJson(JSON.stringify(touring));
    assert.equal(parsedRig.name, 'Arena Touring Rig');

    const file = showFileMod.makeShowFile(structuredClone(touring), [], structuredClone(presetsMod.INITIAL_SHOW_STATE), null);
    const parsed = showFileMod.parseShowFile(JSON.stringify(file));
    assert.equal(parsed.rig.name, 'Arena Touring Rig');

    const patch = dmxPatchMod.buildDmxPatch(parsed.rig);
    const badUnits = patch.units.filter((u) => u.conflict || u.overflow);
    assert.equal(badUnits.length, 0, `DMX conflicts/overflows: ${JSON.stringify(badUnits)}`);

    // Check zero catalog channel drift against equipmentCatalog.
    const allGroups = [
      ...touring.trussPods.flatMap((p) => p.fixtures),
      ...touring.floorFx,
    ];
    for (const group of allGroups) {
      if (!group.catalogId) continue;
      const drift = equipmentCatalogMod.checkCatalogChannelDrift(group);
      assert.equal(drift, undefined, `Catalog channel drift for ${group.id}: ${JSON.stringify(drift)}`);
    }
  });

  it('publishes an exact admission ledger matching DMX patch, verified profiles, pixel cell architecture, and beam profiles', () => {
    const ledger = touringRigsMod.TOURING_RIG_ADMISSION_LEDGER.arena_touring_rig;
    const touring = touringRigsMod.TOURING_RIG_TEMPLATES.arena_touring_rig;
    assert.ok(ledger, 'TOURING_RIG_ADMISSION_LEDGER.arena_touring_rig must exist');
    assert.equal(ledger.name, 'Arena Touring Rig');
    assert.equal(ledger.baselineComparisonTemplate, 'arena_mainstage');
    assert.equal(ledger.budgetAdmission.extraTextures, 0);
    assert.equal(ledger.budgetAdmission.beamAttributeSlotsUsed, 15);
    assert.equal(ledger.budgetAdmission.beamAttributeSlotLimit, 16);
    assert.equal(ledger.budgetAdmission.extraBeamDrawsPerView, 0);
    assert.equal(ledger.budgetAdmission.extraCurtainBladeDrawsPerViewHigh, 1);
    assert.equal(ledger.budgetAdmission.extraCurtainBladeDrawsPerViewLow, 0);
    assert.equal(ledger.budgetAdmission.editorVrHardCeilings.maxStereoCalls, opticsMod.EDITOR_VR_MAX_STEREO_CALLS);
    assert.equal(ledger.budgetAdmission.editorVrHardCeilings.maxStereoTriangles, opticsMod.EDITOR_VR_MAX_STEREO_TRIS);
    assert.equal(ledger.budgetAdmission.xrShowHardCeilings.maxPerViewCalls, opticsMod.XR_SHOW_MAX_CALLS_PER_VIEW);
    assert.equal(ledger.budgetAdmission.xrShowHardCeilings.maxStereoCalls, opticsMod.XR_SHOW_MAX_STEREO_CALLS);
    assert.equal(ledger.budgetAdmission.xrShowHardCeilings.maxPerViewTriangles, opticsMod.XR_SHOW_MAX_TRIS_PER_VIEW);
    assert.equal(ledger.budgetAdmission.xrShowHardCeilings.maxStereoTriangles, opticsMod.XR_SHOW_MAX_STEREO_TRIS);

    // Cross-check DMX footprint directly against buildDmxPatch.
    const patch = dmxPatchMod.buildDmxPatch(touring);
    const u1Channels = patch.units.filter((u) => u.universe === 1).reduce((sum, u) => sum + u.width, 0);
    const u2Channels = patch.units.filter((u) => u.universe === 2).reduce((sum, u) => sum + u.width, 0);
    assert.equal(ledger.dmxFootprint.universe1ChannelsUsed, u1Channels);
    assert.equal(ledger.dmxFootprint.universe2ChannelsUsed, u2Channels);
    assert.ok(u1Channels <= 512 && u1Channels > 0, `U1 footprint ${u1Channels} <= 512`);
    assert.ok(u2Channels <= 512 && u2Channels > 0, `U2 footprint ${u2Channels} <= 512`);

    // Every verified catalog fixture in Arena Touring Rig must exist in VERIFIED_FIXTURE_CATALOG with matching cells.
    const expectedIds = [
      'chauvet-colorado-pxl-bar-16',
      'chauvet-rogue-r1-beamwash',
      'claypaky-sharpy',
      'glp-impression-x4-bar-20',
      'glp-jdc1',
      'martin-mac-aura-xip',
      'robe-megapointe',
      'robe-spiider',
    ];
    assert.deepEqual([...ledger.verifiedProfileIds], expectedIds);

    let verifiedCellsTotal = 0;
    for (const grp of ledger.groups) {
      assert.ok(grp.dmxEndChannel <= 512, `Group ${grp.groupId} exceeds 512 (${grp.dmxEndChannel})`);
      if (grp.catalogId) {
        const profile = verifiedCatalogMod.getVerifiedFixtureProfile(grp.catalogId);
        assert.ok(profile, `Verified profile missing for ${grp.catalogId}`);
        assert.equal(grp.pixelCellsPerUnit, profile.cells.controllableCells, `Cell mismatch on ${grp.catalogId}`);
        assert.equal(grp.pixelLayout, profile.cells.cellLayout, `Cell layout mismatch on ${grp.catalogId}`);
        if (profile.cells.controllableCells > 1) {
          verifiedCellsTotal += profile.cells.controllableCells * grp.count;
        }
      }
    }
    assert.equal(ledger.pixelCellSummary.totalControllableCells, verifiedCellsTotal);
    assert.equal(ledger.pixelCellSummary.curtainBarFixtures, 12);
    assert.equal(ledger.pixelCellSummary.curtainBladeMaxTrisPerViewHigh, 480);

    // Verify distinct beam profiles resolve for needle beams vs wide washes.
    const sharpy = beamProfileMod.resolveTouringBeamProfile({
      catalogId: 'claypaky-sharpy',
      fixtureType: 'beam',
      zoom01: 0.25,
    });
    const aura = beamProfileMod.resolveTouringBeamProfile({
      catalogId: 'martin-mac-aura-xip',
      fixtureType: 'wash',
      zoom01: 0.75,
    });
    const rogue = beamProfileMod.resolveTouringBeamProfile({
      catalogId: 'chauvet-rogue-r1-beamwash',
      fixtureType: 'wash',
      zoom01: 0.75,
    });
    assert.ok(sharpy.beamDeg <= 3.8, `Sharpy needle beamDeg=${sharpy.beamDeg}`);
    assert.ok(aura.beamDeg > sharpy.beamDeg * 5, `Aura wide wash ${aura.beamDeg} >> Sharpy ${sharpy.beamDeg}`);
    assert.ok(rogue.fieldDeg > rogue.beamDeg, `Rogue R1 dual-threshold field ${rogue.fieldDeg} > beam ${rogue.beamDeg}`);
  });
});

function createMockDirectorHost(rig) {
  const scene = new THREE.Scene();
  const fog = new THREE.FogExp2(0x05050a, 0.015);
  scene.fog = fog;
  const mats = {
    stageDeck: new THREE.MeshStandardMaterial(),
    darkSteel: new THREE.MeshStandardMaterial(),
    aluminumTruss: new THREE.MeshStandardMaterial(),
    fixtureBody: new THREE.MeshStandardMaterial(),
    hardwareBody: new THREE.MeshStandardMaterial(),
    speakerCabinet: new THREE.MeshStandardMaterial(),
    speakerGrille: new THREE.MeshStandardMaterial(),
    chrome: new THREE.MeshStandardMaterial(),
  };
  const renderer = {
    xr: { isPresenting: false, enabled: false },
    coordinateSystem: THREE.WebGLCoordinateSystem,
    toneMapping: THREE.ACESFilmicToneMapping,
    toneMappingExposure: 1,
    getContext: () => ({ getParameter: () => 256 }),
    getRenderTarget: () => null,
    setRenderTarget: () => {},
    getActiveCubeFace: () => 0,
    getActiveMipmapLevel: () => 0,
    getPixelRatio: () => 1,
    setPixelRatio: () => {},
    getScissorTest: () => false,
    setScissorTest: () => {},
    getScissor: (v) => v.set(0, 0, 1280, 900),
    setScissor: () => {},
    shadowMap: { enabled: false },
    getViewport: (v) => v.set(0, 0, 1280, 900),
    setViewport: () => {},
    getClearColor: (c) => c.setHex(0x000000),
    getClearAlpha: () => 1,
    setClearColor: () => {},
    clear: () => {},
    render: () => {},
  };
  return {
    mats,
    host: {
      scene,
      renderer,
      fog,
      renderTier: 'high',
      mats,
      isDisposed: () => false,
      isContextLost: () => false,
      getCurrentRig: () => rig,
      getRoofY: () => 14,
      getCrowdBaseTransforms: () => [{ x: 0, y: 0, z: 12, concertTemplate: true, embeddedPhone: true }],
      isMainAppWebXrActive: () => false,
      hasWebXrLease: () => false,
      getMovingFixtures: () => [],
      rebuildRigBatcher: () => {},
      rebuildBeamPools: () => {},
      getReflectionCaptureBaseExclusions: () => [],
    },
  };
}

describe('B5 Commit 2: Seven-act Detroit touring programs (profile beams, pixel cells, arm curves, explicit confetti & runtime isolation)', () => {
  it('enriches all 7 Detroit concert stages with verified touring fixture profiles at 0 DMX conflicts while leaving stock RIG_TEMPLATES untouched', () => {
    for (const act of concertSetlistMod.DETROIT_CONCERT_ACTS) {
      const bundle = concertSetlistMod.resolveConcertActStage(act);
      const groups = [...bundle.rig.trussPods.flatMap((p) => p.fixtures), ...bundle.rig.floorFx];
      const verifiedIds = groups
        .map((g) => g.catalogId)
        .filter((id) => id && verifiedCatalogMod.getVerifiedFixtureProfile(id));
      assert.ok(verifiedIds.length >= 2, `${act.id} must resolve verified touring fixture profiles (got ${verifiedIds.length})`);

      const patch = dmxPatchMod.buildDmxPatch(bundle.rig);
      const bad = patch.units.filter((u) => u.conflict || u.overflow);
      assert.equal(bad.length, 0, `${act.id} must have 0 DMX conflicts/overflows`);

      // Valid catalog metadata (catalogId + dmxMode + dmxChannels), exact unit count, 0 drift,
      // and full parseRigJson + makeShowFile + parseShowFile roundtrip across all 7 Detroit acts.
      const stockPatch = dmxPatchMod.buildDmxPatch(presetsMod.RIG_TEMPLATES[act.rigKey]);
      assert.equal(patch.units.length, stockPatch.units.length, `${act.id} patch unit count matches stock`);
      for (const grp of groups) {
        if (grp.catalogId !== undefined) {
          assert.ok(typeof grp.dmxMode === 'string' && grp.dmxMode.length > 0, `${act.id} group ${grp.id} has dmxMode`);
          assert.ok(typeof grp.dmxChannels === 'number' && grp.dmxChannels >= 1, `${act.id} group ${grp.id} has dmxChannels`);
        }
        assert.equal(equipmentCatalogMod.checkCatalogChannelDrift(grp), undefined, `${act.id} group ${grp.id} has 0 catalog channel drift`);
      }
      assert.equal(rigImportMod.standaloneRigExportIssue(bundle.rig), undefined, `${act.id} must fit U1-U2 standalone export`);
      assert.doesNotThrow(
        () => rigImportMod.parseRigJson(JSON.stringify(bundle.rig)),
        `${act.id} rig must pass default 2-universe parseRigJson`,
      );
      const saved = showFileMod.makeShowFile(
        bundle.rig,
        [{ id: 'c1', name: 'Act Cue', tag: 'A', accent: '#00f0ff', state: presetsMod.INITIAL_SHOW_STATE }],
        presetsMod.INITIAL_SHOW_STATE,
        'c1',
        undefined,
        undefined,
        undefined,
        bundle.stage,
      );
      const reparsed = showFileMod.parseShowFile(JSON.stringify(saved));
      assert.equal(reparsed.rig.name, bundle.rig.name, `${act.id} show roundtrips cleanly`);
    }

    // Stock RIG_TEMPLATES (except signal_tower v7) remain strictly unmutated.
    for (const key of ['small_theatre', 'warehouse_rave', 'club_stage', 'festival_mega', 'arena_mainstage']) {
      const stock = presetsMod.RIG_TEMPLATES[key];
      const stockCatalogs = [
        ...stock.trussPods.flatMap((p) => p.fixtures.map((f) => f.catalogId).filter(Boolean)),
        ...stock.floorFx.map((f) => f.catalogId).filter(Boolean),
      ];
      assert.equal(stockCatalogs.length, 0, `Stock template ${key} must never gain catalogId`);
    }
  });

  it('defines distinct runtime-only programs for all 7 acts with <= 3 Hz pixelFx, distinct arm lift curves, and Act 7-only confetti', () => {
    const programs = directorMod.DETROIT_ACT_PROGRAMS;
    const armCurveIds = new Set();
    const pixelSignatures = new Set();

    for (const act of concertSetlistMod.DETROIT_CONCERT_ACTS) {
      const prog = programs[act.id];
      assert.ok(prog, `Missing DETROIT_ACT_PROGRAMS entry for ${act.id}`);
      assert.ok(prog.pixelFx.effect !== 'off', `${act.id} pixelFx should showcase active pixel program`);
      assert.ok(prog.pixelFx.speedHz > 0 && prog.pixelFx.speedHz <= 3.0, `${act.id} pixelFx speedHz within <= 3 Hz safety bound`);
      armCurveIds.add(prog.armLiftCurve.id);
      pixelSignatures.add(`${prog.pixelFx.effect}:${prog.pixelFx.target}:${prog.pixelFx.direction}:${prog.pixelFx.colorMode}`);
      if (act.id === 'detroit-act-7') {
        assert.equal(prog.confetti, true, 'Act 7 Encore enables confetti');
        assert.deepEqual([...prog.confettiSectionRoles], ['drop', 'finale']);
      } else {
        assert.equal(prog.confetti, false, `${act.id} explicitly disables confetti`);
        assert.equal(prog.confettiSectionRoles.length, 0);
      }
    }
    assert.equal(armCurveIds.size, 7, 'All 7 Detroit acts have distinct arm lift curve IDs');
    assert.equal(pixelSignatures.size, 7, 'All 7 Detroit acts have distinct pixelFx signatures');
  });

  it('Sprint 102: Acts 2 to 7 give every section exactly one effect entry, alone-sections show only the signature, payoffs show everything, confetti stays in Act 7', async () => {
    const programs = directorMod.DETROIT_ACT_PROGRAMS;
    const alone = {
      'detroit-act-2': 'Laser Tunnel', 'detroit-act-3': 'Bridge Lift', 'detroit-act-4': 'Starlight',
      'detroit-act-5': 'Laser Sweep', 'detroit-act-6': 'Midnight Blues', 'detroit-act-7': 'Dub Laser Solo',
    };
    const payoff = {
      'detroit-act-2': 'Second Impact', 'detroit-act-3': 'Club Rush', 'detroit-act-4': 'Tower Peak',
      'detroit-act-5': 'Movement Peak', 'detroit-act-6': 'Arena Finale', 'detroit-act-7': 'Grand Encore',
    };
    const active = (e) => Object.keys(e).filter((k) => e[k] !== undefined && e[k] !== false).sort();
    for (const act of concertSetlistMod.DETROIT_CONCERT_ACTS) {
      const n = Number(act.id.split('-').pop());
      const prog = programs[act.id];
      if (n === 1) {
        assert.ok(prog.sectionEffects, 'Act 1 keeps its table');
        assert.ok(!('wristbands' in prog.sectionEffects['Arp Overture']), 'Act 1 table is untouched');
        continue;
      }
      assert.ok(prog.sectionEffects && Object.isFrozen(prog.sectionEffects), `${act.id} has a frozen sectionEffects table`);
      const labels = new Set(act.sections.map((s) => s.label));
      assert.deepEqual([...Object.keys(prog.sectionEffects)].sort(), [...labels].sort(), `${act.id} table matches the set list labels exactly`);
      for (const label of labels) {
        assert.ok(Object.isFrozen(prog.sectionEffects[label]), `${act.id} ${label} entry is frozen`);
      }
      assert.deepEqual(active(prog.sectionEffects[alone[act.id]]).filter((k) => k !== 'pixelFx' && k !== 'wristbands'), alone[act.id] === 'Bridge Lift' ? ['mirrorBall'] : alone[act.id] === 'Midnight Blues' ? ['phones'] : []);
      assert.ok(!prog.sectionEffects[alone[act.id]].pixelFx, `${alone[act.id]} has no pixel effects`);
      assert.ok(prog.sectionEffects[alone[act.id]].wristbands === undefined || alone[act.id] === 'Laser Sweep' || alone[act.id] === 'Midnight Blues', `${alone[act.id]} has no wristbands unless it is the signature`);
      const p = prog.sectionEffects[payoff[act.id]];
      assert.equal(p.pixelFx, true, `${payoff[act.id]} has pixel effects`);
      assert.equal(p.wristbands, 'role', `${payoff[act.id]} has wristbands`);
      assert.equal(p.mirrorBall === true, n === 3, `${payoff[act.id]} mirror ball only in Act 3`);
      assert.equal(p.phones === true, n === 6 || n === 7, `${payoff[act.id]} phones only in Acts 6 and 7`);
    }
    // Act 3's mirror ball and Acts 6/7's phones appear only in the listed sections.
    const withKey = (actId, key) => Object.entries(programs[actId].sectionEffects).filter(([, e]) => e[key] === true).map(([l]) => l).sort();
    assert.deepEqual(withKey('detroit-act-3', 'mirrorBall'), ['Bridge Lift', 'Club Rush', 'Last Call']);
    assert.deepEqual(withKey('detroit-act-6', 'phones'), ['Arena Finale', 'Midnight Blues', 'Warm Resolve']);
    assert.deepEqual(withKey('detroit-act-7', 'phones'), ['Curtain Call', 'Dub Space', 'Grand Encore', 'Operatic Veil']);
    assert.deepEqual(withKey('detroit-act-2', 'phones').concat(withKey('detroit-act-4', 'phones'), withKey('detroit-act-5', 'mirrorBall')), []);
    // The live DJ cameras belong to the drops of Acts 4 to 7.
    assert.deepEqual(withKey('detroit-act-3', 'sideCameras'), []);
    assert.deepEqual(withKey('detroit-act-4', 'sideCameras'), ['Afterglow', 'Signal Climax', 'Tower Peak']);
    assert.deepEqual(withKey('detroit-act-5', 'sideCameras'), ['Mainstage Drive', 'Mega Climax', 'Movement Peak', 'Overdrive']);
    assert.deepEqual(withKey('detroit-act-6', 'sideCameras'), ['Arena Finale', 'Arena Groove', 'Hits the Floor', 'Soul Surge']);
    assert.deepEqual(withKey('detroit-act-7', 'sideCameras'), ['Cathedral Wave', 'Encore Surge', 'Grand Encore', 'The Trail']);
    // Confetti is still pinned to Act 7.
    for (const id of Object.keys(programs)) assert.equal(programs[id].confetti, id === 'detroit-act-7', `${id} confetti`);

    // Runtime: a signature-only section turns pixel effects off; a payoff turns them back on.
    const { host } = createMockDirectorHost(presetsMod.RIG_TEMPLATES.signal_tower);
    const director = new directorMod.ConcertOpticsDirector(host);
    await director.setDetroitActOpticalScenery('detroit-act-5');
    director.updateDetroitSectionDynamics('breakdown', 1, 'Laser Sweep');
    assert.equal(director.getActivePixelFx().effect, 'off', 'Laser Sweep has no pixel effects');
    director.updateDetroitSectionDynamics('drop', 1, 'Movement Peak');
    assert.equal(director.getActivePixelFx().effect, programs['detroit-act-5'].pixelFx.effect, 'Movement Peak has pixel effects');
    director.updateDetroitSectionDynamics('drop', 1);
    assert.equal(director.getActivePixelFx().effect, programs['detroit-act-5'].pixelFx.effect, 'a role-only call keeps today\'s behaviour');
  });

  it('executes explicit confetti enable/disable transitions across acts & Act 7 sections, blackout dominance, arm curves, and spotless exit restoration', async () => {
    const { host, mats } = createMockDirectorHost(presetsMod.RIG_TEMPLATES.signal_tower);
    const director = new directorMod.ConcertOpticsDirector(host);

    // Author user optics before entering Detroit.
    const userAuthored = opticsMod.normalizeConcertOptics({
      scenery: 'theatre-drapes',
      gobo: { slot: 3, focus: 0.4 },
      heightHaze: true,
      venueGrounding: { enabled: false, trimSheets: false },
      mirrorBall: { enabled: false, rpm: 1.5 },
      balladPhones: false,
      pixelFx: { effect: 'wave', direction: 'reverse', speedHz: 0.9, width: 0.4, colorMode: 'fixture', target: 'all' },
      confetti: { enabled: false },
    });
    director.applyAuthoredFromShowState(userAuthored);
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(director.getDiagnostics().gobos.slot, 3);
    assert.equal(director.getActivePixelFx().effect, 'wave');
    assert.equal(director.isConfettiEnabled(), false);

    // Cycle Acts 1..6: confetti explicitly stays OFF, pixelFx & arm lift curves switch cleanly.
    const scratch = { lift: 0, wave: 0 };
    const dropLifts = {};
    for (let i = 1; i <= 6; i++) {
      const actId = `detroit-act-${i}`;
      const summary = await director.setDetroitActOpticalScenery(actId);
      assert.ok(summary, `${actId} summary returned`);
      assert.equal(summary.confetti, false, `${actId} confetti OFF`);
      assert.equal(director.isConfettiEnabled(), false);
      assert.equal(summary.pixelFx.effect, directorMod.DETROIT_ACT_PROGRAMS[actId].pixelFx.effect);
      assert.equal(director.getDiagnostics().detroitArmLiftCurveId, directorMod.DETROIT_ACT_PROGRAMS[actId].armLiftCurve.id);
      assert.equal(director.evaluateDetroitArmMotion(true, 0.75, 0.70, true, 'drop', scratch), true);
      dropLifts[actId] = scratch.lift;
    }

    // Enter Act 7 Encore: confetti enables explicitly + arm curve reaches peak.
    const act7Summary = await director.setDetroitActOpticalScenery('detroit-act-7');
    assert.equal(act7Summary.confetti, true);
    assert.equal(act7Summary.pixelFx.effect, 'rainbow');
    assert.equal(act7Summary.armLiftCurveId, 'encore-climax');
    assert.equal(director.isConfettiEnabled(), true);
    assert.equal(director.evaluateDetroitArmMotion(true, 0.75, 0.70, true, 'finale', scratch), true);
    assert.ok(scratch.lift > dropLifts['detroit-act-6'], `Act 7 finale lift (${scratch.lift}) > Act 6 ballad lift (${dropLifts['detroit-act-6']})`);

    // Allow lazy ConfettiSystem to load, then test explicit section transitions + deterministic seeks + blackout.
    await director.preloadConfettiSystem();
    await new Promise((r) => setTimeout(r, 20));
    const stepFrame = (timeSec, blackout = false) => {
      director.updateEnvironmentAndEmitters({
        dt: 1 / 60,
        timeSec,
        effHaze: 0.4,
        previewMaster: 1,
        blackout,
        beams: [],
        stagePower: 1,
      });
    };

    // Act 7 intro -> confetti explicitly suppressed.
    director.updateDetroitSectionDynamics('intro', 2.0);
    stepFrame(10, false);
    assert.equal(director.isConfettiEnabled(), false);
    assert.equal(director.getDiagnostics().confetti.activeInstances, 0);

    // Act 7 drop ("The Trail") at 2.4s -> confetti active at deterministic age 2.4s.
    director.updateDetroitSectionDynamics('drop', 2.4);
    await new Promise((r) => setTimeout(r, 20));
    stepFrame(12, false);
    assert.equal(director.isConfettiEnabled(), true);
    assert.ok(director.getDiagnostics().confetti.activeInstances > 0, 'Confetti active on Act 7 drop');
    assert.ok(Math.abs(director.getDiagnostics().confetti.ageSeconds - 2.4) < 1e-4, 'Deterministic section burst age');

    // Blackout dominates confetti immediately, and releasing blackout recovers cleanly.
    stepFrame(12.1, true);
    assert.equal(director.getDiagnostics().confetti.activeInstances, 0, 'Blackout suppresses confetti');
    stepFrame(12.2, false);
    assert.ok(director.getDiagnostics().confetti.activeInstances > 0, 'Confetti recovers after blackout');

    // Act 7 breakdown ("Dub Laser Solo") -> confetti explicitly suppressed.
    director.updateDetroitSectionDynamics('breakdown', 1.0);
    stepFrame(13, false);
    assert.equal(director.isConfettiEnabled(), false);
    assert.equal(director.getDiagnostics().confetti.activeInstances, 0);

    // Act 7 Grand Encore finale at 1.2s -> confetti re-enables deterministically; Curtain Call outro suppresses again.
    director.updateDetroitSectionDynamics('finale', 1.2);
    stepFrame(14, false);
    assert.equal(director.isConfettiEnabled(), true);
    assert.ok(director.getDiagnostics().confetti.activeInstances > 0);
    assert.ok(Math.abs(director.getDiagnostics().confetti.ageSeconds - 1.2) < 1e-4);

    director.updateDetroitSectionDynamics('outro', 0.5);
    stepFrame(15, false);
    assert.equal(director.isConfettiEnabled(), false);
    assert.equal(director.getDiagnostics().confetti.activeInstances, 0);

    // Backward seek directly back into finale re-enables at exact deterministic age.
    director.updateDetroitSectionDynamics('finale', 3.5);
    stepFrame(16, false);
    assert.equal(director.isConfettiEnabled(), true);
    assert.ok(Math.abs(director.getDiagnostics().confetti.ageSeconds - 3.5) < 1e-4);

    // Jump Act 7 -> Act 6 explicitly suppresses confetti.
    await director.setDetroitActOpticalScenery('detroit-act-6');
    stepFrame(17, false);
    assert.equal(director.isConfettiEnabled(), false);
    assert.equal(director.getDiagnostics().confetti.activeInstances, 0);

    // Exiting Detroit via null cleanly restores exact user-authored ShowState.concertOptics and clears arm curve.
    const exitSummary = await director.setDetroitActOpticalScenery(null);
    assert.equal(director.isDetroitActActive(), false);
    assert.equal(exitSummary.goboSlot, 3);
    assert.equal(exitSummary.pixelFx.effect, 'wave');
    assert.equal(exitSummary.pixelFx.direction, 'reverse');
    assert.equal(exitSummary.confetti, false);
    assert.equal(exitSummary.armLiftCurveId, null);
    assert.equal(director.getDiagnostics().gobos.slot, 3);
    assert.equal(director.getActivePixelFx().effect, 'wave');
    assert.equal(director.isConfettiEnabled(), false);
    assert.equal(director.evaluateDetroitArmMotion(true, 0.8, 0.8, true, 'drop', scratch), false);

    director.dispose();
    for (const m of Object.values(mats)) m.dispose();
  });

  it('S93: Act 1 sections switch pixel effects and phones per the table, and other acts keep today\'s behaviour with a label', async () => {
    const { host, mats } = createMockDirectorHost(presetsMod.RIG_TEMPLATES.signal_tower);
    const director = new directorMod.ConcertOpticsDirector(host);
    const stepFrame = () => director.updateEnvironmentAndEmitters({
      dt: 1 / 60, timeSec: 10, effHaze: 0.4, previewMaster: 1, blackout: false, beams: [], stagePower: 1,
    });
    const settle = async () => {
      await new Promise((r) => setTimeout(r, 20));
      await director.reconcileBalladPhoneOwnership();
    };

    // label -> which effects are on (an unlisted effect is off).
    const table = {
      'Arp Overture': {}, 'First Pulse': {}, 'Moving Patterns': {}, Marquee: {}, 'Horizon Swell': {}, 'Held Breath': {},
      'Mirror Ball': { mirrorBall: true },
      'Phone Stars': { phones: true }, Breath: { phones: true }, 'Fade to Dark': { phones: true },
      Sparkle: { pixelFx: true }, 'Layer Up': { pixelFx: true }, 'Second Wave': { pixelFx: true },
      'Soaring Lead': { mirrorBall: true, pixelFx: true },
      'Curtain Rise': { mirrorBall: true, phones: true, pixelFx: true },
    };
    const act1 = concertSetlistMod.DETROIT_CONCERT_ACTS[0];
    const labels = act1.sections.map((s) => s.label);
    assert.deepEqual([...labels].sort(), Object.keys(table).sort(), 'the table covers every Act 1 section and nothing else');

    const summary = await director.setDetroitActOpticalScenery('detroit-act-1');
    assert.ok(summary);
    await settle();
    const act1Fx = directorMod.DETROIT_ACT_PROGRAMS['detroit-act-1'].pixelFx.effect;
    assert.notEqual(act1Fx, 'off');

    // Without a label the whole act behaves as before: pixel effect and phones both on.
    director.updateDetroitSectionDynamics('groove', 1);
    stepFrame();
    assert.equal(director.getActivePixelFx().effect, act1Fx);
    assert.ok(director.getConcertPhoneGlowUniform().value > 0, 'phones glow when no section label is given');

    for (const section of act1.sections) {
      const want = table[section.label];
      director.updateDetroitSectionDynamics(section.role, 1, section.label);
      stepFrame();
      assert.equal(
        director.getActivePixelFx().effect,
        want.pixelFx ? act1Fx : 'off',
        `${section.label}: pixel effect ${want.pixelFx ? 'on' : 'off'}`,
      );
      assert.equal(
        director.getConcertPhoneGlowUniform().value > 0,
        want.phones === true,
        `${section.label}: phones ${want.phones ? 'on' : 'off'}`,
      );
    }
    // Leaving the labelled sections (no label) restores everything, and the stored effect is never rewritten.
    director.updateDetroitSectionDynamics('groove', 1);
    stepFrame();
    assert.equal(director.getActivePixelFx().effect, act1Fx);
    assert.ok(director.getConcertPhoneGlowUniform().value > 0);

    // Act 6 has no section with an Act 1 label, so that label changes nothing.
    await director.setDetroitActOpticalScenery('detroit-act-6');
    await settle();
    const act6 = directorMod.DETROIT_ACT_PROGRAMS['detroit-act-6'];
    assert.ok(!act6.sectionEffects?.['Arp Overture']);
    assert.equal(act6.balladPhones, true);
    director.updateDetroitSectionDynamics('groove', 1, 'Arp Overture');
    stepFrame();
    assert.equal(director.getActivePixelFx().effect, act6.pixelFx.effect);
    assert.notEqual(director.getActivePixelFx().effect, 'off');
    assert.ok(director.getConcertPhoneGlowUniform().value > 0, 'Act 6 phones stay on under an unknown label');

    // Act 2 likewise keeps its own pixel effect when a label is given.
    await director.setDetroitActOpticalScenery('detroit-act-2');
    director.updateDetroitSectionDynamics('intro', 1, 'Mirror Ball');
    assert.equal(director.getActivePixelFx().effect, directorMod.DETROIT_ACT_PROGRAMS['detroit-act-2'].pixelFx.effect);

    director.dispose();
    for (const m of Object.values(mats)) m.dispose();
  });

  it('Core 1 L3: onWebXrEnter strips venue room-dot hooks from mirror-ball receivers and onWebXrExit restores them', async () => {
    const shaderHooksMod = await vite.ssrLoadModule('/src/engine/shaderHookRegistry.ts');
    const { host, mats } = createMockDirectorHost(presetsMod.RIG_TEMPLATES.small_theatre);
    const venueWallMat = new THREE.MeshStandardMaterial({ color: 0x222222 });
    const venueRoot = new THREE.Group();
    venueRoot.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), venueWallMat));
    let lease = false;
    const xrHost = {
      ...host,
      hasWebXrLease: () => lease,
      getVenueRoot: () => venueRoot,
    };
    const director = new directorMod.ConcertOpticsDirector(xrHost);
    await director.setMirrorBallEnabled(true, { staticProbe: false, aerialSparkleFan: false });
    assert.equal(shaderHooksMod.hasShaderHook(venueWallMat, 'mirror-ball-room-dots'), true, 'desktop high tier attaches room dots to venue walls');
    assert.equal(shaderHooksMod.hasShaderHook(mats.stageDeck, 'mirror-ball-room-dots'), true);

    lease = true;
    director.onWebXrEnter();
    assert.equal(shaderHooksMod.hasShaderHook(venueWallMat, 'mirror-ball-room-dots'), false, 'XR entry detaches room dots from venue walls');
    assert.equal(shaderHooksMod.hasShaderHook(mats.stageDeck, 'mirror-ball-room-dots'), true, 'XR keeps deck receiver');

    lease = false;
    director.onWebXrExit();
    assert.equal(shaderHooksMod.hasShaderHook(venueWallMat, 'mirror-ball-room-dots'), true, 'XR exit restores room dots on venue walls');

    director.dispose();
    venueWallMat.dispose();
    for (const m of Object.values(mats)) m.dispose();
  });

  it('invalidates an in-flight concert crowd preload when exiting Detroit before preload settles (no stale crowd flip or rebuild)', async () => {
    const stageEngineMod = await vite.ssrLoadModule('/src/engine/StageEngine.ts');
    let resolvePreload;
    let rebuildCount = 0;
    const fakeEngine = {
      disposed: false,
      crowdPresentation: 'library',
      preDetroitCrowdPresentation: null,
      crowdPresentationGen: 0,
      lastRebuildSource: { name: 'mock' },
      lastRebuildStage: undefined,
      lastRebuildCrowd: undefined,
      opticsDirector: {
        getConcertCrowdModuleSync: () => null,
        preloadConcertCrowd: () => new Promise((resolve) => { resolvePreload = resolve; }),
        setDetroitActOpticalScenery: () => Promise.resolve(null),
        releaseDetroitOpticsOverride: () => {},
      },
      preloadBeamProfileResolver: () => Promise.resolve(),
      rebuildRig: () => { rebuildCount++; },
      setCrowdPresentation: stageEngineMod.StageEngine.prototype.setCrowdPresentation,
      setDetroitActOpticalScenery: stageEngineMod.StageEngine.prototype.setDetroitActOpticalScenery,
      releaseDetroitOpticsOverride: stageEngineMod.StageEngine.prototype.releaseDetroitOpticsOverride,
    };

    // Enter Detroit -> kicks off async preloadConcertCrowd() while crowdPresentation is still 'library'.
    const pendingConcert = fakeEngine.setCrowdPresentation('concert');
    assert.equal(fakeEngine.crowdPresentation, 'library');

    // Exit Detroit BEFORE preload resolves -> must bump crowdPresentationGen even on early return!
    await fakeEngine.setCrowdPresentation('library', { skipRebuild: true });

    // Now resolve the stale preload -> MUST NOT flip crowdPresentation to 'concert' or rebuild!
    resolvePreload({ fake: true });
    await pendingConcert;
    assert.equal(fakeEngine.crowdPresentation, 'library', 'stale preload must not overwrite restored library presentation');
    assert.equal(rebuildCount, 0, 'stale preload must not trigger a post-exit rig rebuild');
  });

  it('restores the posed presentation synchronously before rebuilding Signal Tower', async () => {
    const { StageEngine } = await vite.ssrLoadModule('/src/engine/StageEngine.ts');
    const fakeEngine = {
      crowdPresentation: 'concert',
      preDetroitCrowdPresentation: 'posed',
      crowdPresentationGen: 0,
      lastRebuildSource: {},
      opticsDirector: {
        getConcertCrowdModuleSync: () => ({}),
        preloadConcertCrowd: () => assert.fail('the loaded module requires no preload'),
        setDetroitActOpticalScenery: () => Promise.resolve(),
      },
      rebuildRig: () => assert.fail('the caller owns the venue rebuild'),
      setCrowdPresentation: StageEngine.prototype.setCrowdPresentation,
    };
    const restore = StageEngine.prototype.setDetroitActOpticalScenery.call(fakeEngine, null, { skipCrowdRebuild: true });
    assert.equal(fakeEngine.crowdPresentation, 'posed', 'the immediate venue rebuild sees the restored presentation');
    await restore;
    fakeEngine.crowdPresentation = 'concert';
    fakeEngine.preDetroitCrowdPresentation = 'posed';
    fakeEngine.opticsDirector.getConcertCrowdModuleSync = () => null;
    const fallback = StageEngine.prototype.setDetroitActOpticalScenery.call(fakeEngine, null, { skipCrowdRebuild: true });
    assert.equal(fakeEngine.crowdPresentation, 'posed', 'restore never retries a failed optional import');
    await fallback;
  });
});
