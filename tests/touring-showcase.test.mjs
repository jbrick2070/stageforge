import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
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

before(async () => {
  vite = await createServer({
    root: process.cwd(),
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
    appType: 'custom',
    logLevel: 'error',
  });
  touringRigsMod = await vite.ssrLoadModule('/src/data/touringRigs.ts');
  presetsMod = await vite.ssrLoadModule('/src/data/presets.ts');
  rigImportMod = await vite.ssrLoadModule('/src/data/rigImport.ts');
  showFileMod = await vite.ssrLoadModule('/src/data/showFile.ts');
  dmxPatchMod = await vite.ssrLoadModule('/src/data/dmxPatch.ts');
  equipmentCatalogMod = await vite.ssrLoadModule('/src/data/equipmentCatalog.ts');
  verifiedCatalogMod = await vite.ssrLoadModule('/src/data/verifiedFixtureCatalog.ts');
  beamProfileMod = await vite.ssrLoadModule('/src/engine/beamProfileResolver.ts');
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
