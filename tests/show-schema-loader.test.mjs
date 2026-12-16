import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { createServer } from 'vite';
import { LATEST_SHOW_SCHEMA_VERSION, SHOW_SCHEMA_VERSIONS } from '../src/schemas/registry.ts';

const ROOT = resolve(import.meta.dirname, '..');
const CHECK_BUNDLE = join(ROOT, 'scripts', 'check-bundle.mjs');

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const showFileMod = await compiler.ssrLoadModule('/src/data/showFile.ts');
const loadersMod = await compiler.ssrLoadModule('/src/schemas/showSchemaLoaders.ts');
const savedDesignMod = await compiler.ssrLoadModule('/src/data/savedDesign.ts');
const showBundleMod = await compiler.ssrLoadModule('/src/data/showBundle.ts');
const parseViewerMod = await compiler.ssrLoadModule('/src/viewer/parseViewer.ts');
const xrVerifyMod = await compiler.ssrLoadModule('/src/xr/xrHandoffVerify.ts');
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');
const { INITIAL_SHOW_STATE, SHOW_CUES } = await compiler.ssrLoadModule('/src/data/showSeed.ts');
const { LEGACY_CROWD_CHARACTER_IDS } = await compiler.ssrLoadModule('/src/data/crowdCharacterIds.ts');
const { makeDefaultCrowd, enableCrowdSettings, resolveCrowdLayout, withCrowdModelMix } =
  await compiler.ssrLoadModule('/src/data/crowdPlacement.ts');
const { cloneConcertOptics } = await compiler.ssrLoadModule('/src/data/concertOptics.ts');
const lagoonShowMod = await compiler.ssrLoadModule('/src/spectacle/shows/lagoonNocturne/lagoonShow.ts');
const { exportMvr } = await compiler.ssrLoadModule('/src/interchange/mvr/exportMvr.ts');
const { importMvr } = await compiler.ssrLoadModule('/src/interchange/mvr/importMvr.ts');
const { createMvrXchangeProposal } = await compiler.ssrLoadModule('/src/interchange/mvr/mvrXchangeReview.ts');
const { readArchive, writeArchive, utf8 } = await compiler.ssrLoadModule('/src/interchange/mvr/archive.ts');
const { createDesignerApplyGate, finalizeStage } = await compiler.ssrLoadModule('/src/data/stagePlan.ts');

const {
  __resetShowSchemaStoreForTests,
  ensureShowSchemas,
  estimateShowFileVersion,
  makeShowFile,
  makeShowFileAsync,
  MVR_IMPORT_SCHEMA_VERSIONS,
  MVR_XCHANGE_SCHEMA_VERSIONS,
  parseShowFile,
  parseShowFileAsync,
  preloadAllShowSchemas,
  preloadShowSchemaForDocumentJson,
  ShowSchemaLoadError,
  ShowSchemaNotReadyError,
  showSchemasReady,
  STAGE_DESIGNER_SCHEMA_VERSIONS,
  warmShowSchemasInPairs,
  withShowSchemas,
} = showFileMod;
const { SHOW_SCHEMA_LOADERS } = loadersMod;

const exampleV1 = JSON.parse(
  readFileSync(new URL('../public/examples/amber-walk-on.stageforge.show.json', import.meta.url), 'utf8'),
);

/** Build one canonical valid show document for every released schema version v1..v28. */
async function buildAllVersionFixtures() {
  __resetShowSchemaStoreForTests(null);
  await preloadAllShowSchemas();

  const byVersion = new Map();
  const writeArgsFor = (draft) => [
    draft.rig,
    draft.cues,
    draft.look,
    draft.activeCueId,
    draft.controls,
    draft.timeline,
    draft.media,
    draft.stage,
    draft.interchange,
    draft.crowd,
    draft.cameraShots,
    draft.spectacle ? { spectacle: draft.spectacle, audioLtc: draft.audioLtc } : undefined,
    draft.cableBook,
  ];
  const recordVersion = (draft, expectedVersion) => {
    const args = writeArgsFor(draft);
    const show = makeShowFile(...args);
    assert.equal(show.version, expectedVersion, `expected fixture builder to emit v${expectedVersion}`);
    byVersion.set(expectedVersion, { args: structuredClone(args), show, json: JSON.stringify(show) });
  };

  const draft = structuredClone(exampleV1);
  const hung = draft.rig.trussPods[0].fixtures[0];
  const floor = {
    id: 'deck-spots',
    type: 'floor_beam',
    modelName: 'Deck spot',
    count: 2,
    x: 0,
    z: -1,
    spread: 4,
    dmxUniverse: 2,
    dmxStartChannel: 101,
  };
  draft.rig.floorFx = [floor];

  // v1
  recordVersion(draft, 1);
  // v2
  draft.cues[0].state.movingGroups = { wash: { primaryColor: '#ffb869' } };
  recordVersion(draft, 2);
  // v3
  draft.stage = { format: 'stageforge-native-stage', version: 1, walls: [{ id: 'main-led' }], screenEvents: [] };
  recordVersion(draft, 3);
  // v4
  draft.interchange = { mvr: { synthetic: ['fixture'] } };
  recordVersion(draft, 4);
  // v5
  draft.timeline.frameRate = 25;
  recordVersion(draft, 5);
  // v6
  Object.assign(hung, { catalogId: 'claypaky-sharpy', dmxMode: 'Standard', dmxChannels: 16 });
  recordVersion(draft, 6);
  // v7
  draft.rig.power = { system: 'eu_400_3p', feederA: 63 };
  recordVersion(draft, 7);
  // v8
  draft.look.audioMap = {
    mappings: [{
      id: 'wash-band',
      name: 'Wash band',
      enabled: true,
      source: 'band',
      bands: [0, 1],
      target: { group: 'wash', param: 'dimmer' },
      amount: 0.75,
      attackMs: 12,
      releaseMs: 140,
      threshold: 0.12,
      curve: 'linear',
    }],
  };
  recordVersion(draft, 8);
  // v9
  draft.cues[0].fadeSeconds = 0;
  recordVersion(draft, 9);
  // v10..v14
  draft.crowd = makeDefaultCrowd(draft.rig);
  const crowdModels = [
    'stageforge-human-v1',
    'stageforge-alien-v1',
    'stageforge-fox-v1',
    'stageforge-moth-v1',
    'stageforge-steamboat-1928-pete',
  ];
  for (const [idx, modelId] of crowdModels.entries()) {
    draft.crowd.generatorVersion = idx === 0 ? 1 : 2;
    for (const zone of draft.crowd.zones) zone.modelWeights = [{ modelId, weight: 1 }];
    recordVersion(draft, 10 + idx);
  }
  // v15
  hung.dmxUniverse = 3;
  floor.dmxUniverse = 16;
  recordVersion(draft, 15);
  // v16
  draft.crowd = enableCrowdSettings(draft.rig);
  draft.crowd.settings.characterWeights = Object.fromEntries(LEGACY_CROWD_CHARACTER_IDS.map(id => [id, 1]));
  recordVersion(draft, 16);
  // v17
  hung.unitOverrides = [{ index: 0, fixtureId: 'Spot-7' }];
  recordVersion(draft, 17);
  // v18
  hung.unitOverrides = [{ index: 0, fixtureId: 'Spot-7', unitId: 'AAAAAAAA-0000-4000-8000-000000000007', label: 'Lead Spot' }];
  recordVersion(draft, 18);
  // v19
  draft.stage.layout = {
    trusses: [{ id: 'BBBBBBBB-0000-4000-8000-000000000001', x: -2, z: 0, endX: 2, endZ: 0, height: 6 }],
  };
  recordVersion(draft, 19);
  // v20
  draft.stage.organization = {
    layers: [{ id: 'DDDDDDDD-0000-4000-8000-000000000001', name: 'Lighting' }],
    classes: [],
    members: [],
  };
  recordVersion(draft, 20);
  // v21
  draft.stage.layout.models = [{
    id: 'CCCCCCCC-0000-4000-8000-000000000001',
    name: 'Test Cube',
    assetSha256: 'a'.repeat(64),
    x: 0,
    y: 0,
    z: 0,
    yaw: 0,
    pitch: 0,
    roll: 0,
    scale: 1,
    sourceUnit: 'm',
    autoGround: true,
    bounds: { min: [-0.5, 0, -0.5], max: [0.5, 1, 0.5] },
  }];
  recordVersion(draft, 21);
  // v22
  draft.look.concertOptics = { ...cloneConcertOptics(), heightHaze: true };
  recordVersion(draft, 22);
  // v23
  draft.cameraShots = [{
    id: 'shot-foh',
    name: 'FOH Wide',
    position: [0, 4, 18],
    target: [0, 2, 0],
    fov: 50,
  }];
  recordVersion(draft, 23);
  // v24
  const lagoon = lagoonShowMod.buildBlankLagoonCanvas();
  byVersion.set(24, {
    args: [
      lagoon.rig,
      lagoon.cues,
      lagoon.look,
      lagoon.activeCueId,
      lagoon.controls,
      lagoon.timeline,
      lagoon.media,
      lagoon.stage,
      lagoon.interchange,
      lagoon.crowd,
      lagoon.cameraShots,
      { spectacle: lagoon.spectacle, audioLtc: lagoon.audioLtc },
    ],
    show: lagoon,
    json: JSON.stringify(lagoon),
  });

  // v25 adds optional weights for the expanded detailed roster.
  draft.crowd.settings.characterWeights['f-bird-flamingo'] = 10;
  recordVersion(draft, 25);

  // v26 adds a performer alongside an ordinary prop that shares the same asset.
  draft.stage.layout.models.push({
    ...draft.stage.layout.models[0],
    id: '7DD67A16-ECEC-47EF-9800-2B7736F84968',
    role: 'performer',
    bounds: { min: [-0.4, 0, -0.2], max: [0.4, 1.75, 0.2] },
  });
  recordVersion(draft, 26);

  // v27 adds the Wave J/K cable book covering every v27 field (devices, adapters/fanouts, Socapex circuits,
  // phases, unitPorts, runs with waypoints/drops/slack/lengthOverride/redundancy, stockTables, profiles, settings).
  draft.cableBook = {
    devices: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        name: 'Stage Left Power Distro',
        role: 'infrastructure',
        category: 'power_distro',
        department: 'power',
        position: { x: -6, y: 0.6, z: -2.5 },
        locationLabel: 'SL Wing',
        profileId: 'prof-power',
        electrical: { voltageV: 208, maxAmps: 60, phases: 3, continuousFactor: 0.8, loadWatts: 50, powerFactor: 0.95 },
        ports: [
          {
            id: 'soca-a',
            label: 'Socapex A',
            connector: 'socapex_19',
            signal: 'power_ac_1p',
            direction: 'out',
            circuits: 6,
            electrical: { voltageV: 120, maxAmps: 20, phases: 1, continuousFactor: 0.8 },
            notes: 'Overhead front truss feed',
          },
          {
            id: 'custom-aux',
            label: 'Custom Aux',
            connector: 'other',
            connectorLabel: 'Anderson SB50',
            signal: 'power_dc',
            direction: 'out',
          },
        ],
        notes: 'Primary dimmer beach distro',
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        name: 'Socapex 6-Way Breakout',
        role: 'fanout',
        category: 'breakout',
        department: 'power',
        ports: [
          { id: 'soca-in', label: 'Socapex In', connector: 'socapex_19', signal: 'power_ac_1p', direction: 'in', circuits: 6 },
          { id: 'ckt-1', label: 'Ckt 1', connector: 'powercon_true1_out', signal: 'power_ac_1p', direction: 'out', phase: 'L1', electrical: { voltageV: 120, maxAmps: 20, phases: 1 } },
        ],
        internals: [
          { fromPortId: 'soca-in', toPortId: 'ckt-1', fromCircuit: 1, phase: 'L1', signal: 'power_ac_1p', notes: 'Circuit 1 breakout' },
        ],
      },
    ],
    unitPorts: [
      {
        target: 'wall:main-led',
        ports: [
          { id: 'power-in', label: 'LED Power In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in' },
          { id: 'data-in', label: 'LED Data In', connector: 'ethercon_rj45', signal: 'ethernet_control', direction: 'in' },
        ],
      },
    ],
    runs: [
      {
        id: '33333333-3333-4333-8333-333333333333',
        cableNumber: 'PWR-101',
        label: 'Distro to Breakout A',
        signal: 'power_ac_1p',
        from: { target: 'device:11111111-1111-4111-8111-111111111111', portId: 'soca-a', labelSnapshot: 'Stage Left Power Distro' },
        to: { target: 'device:22222222-2222-4222-8222-222222222222', portId: 'soca-in', labelSnapshot: 'Socapex 6-Way Breakout' },
        media: '12/14 AWG Socapex Multicore',
        gaugeAwg: 12,
        crossSectionMm2: 3.31,
        conductorCount: 18,
        maxAmps: 20,
        maxLengthM: 50,
        voltageDropPerAmpM: 0.011,
        lengthOverrideM: 18.5,
        waypoints: [{ x: -6, y: 5.5, z: -2.5 }, { x: -2, y: 5.5, z: -1 }],
        dropFromM: 1.5,
        dropToM: 0.5,
        slackM: 2,
        stockTableId: 'std-power',
        profileId: 'prof-power',
        installation: 'truss_loom',
        redundancy: { id: 'ring-a', kind: 'backup' },
        diagramGroup: 'Overhead Power',
        notes: 'Loomed along upstage leg',
      },
      {
        id: '44444444-4444-4444-8444-444444444444',
        label: 'Breakout to Lead Spot',
        signal: 'power_ac_1p',
        from: { target: 'device:22222222-2222-4222-8222-222222222222', portId: 'ckt-1' },
        to: { target: 'fixture:AAAAAAAA-0000-4000-8000-000000000007', portId: 'power-in', labelSnapshot: 'Lead Spot' },
      },
    ],
    stockTables: [
      { id: 'std-power', name: 'Standard Power Stock', signal: 'power_ac_1p', lengthsM: [3, 5, 10, 15, 25, 30] },
      { id: 'empty-stock', name: 'Empty Stock Table', lengthsM: [] },
    ],
    profiles: [
      {
        id: 'prof-power',
        name: 'Touring 120V Branch',
        signal: 'power_ac_1p',
        maxRunLengthM: 60,
        maxVoltageDropWarnPct: 3,
        maxVoltageDropFailPct: 5,
        maxLoadUtilization: 0.8,
        maxDmxFixturesPerRun: 32,
        maxBranchCurrentA: 20,
        allowNetworkRing: true,
        installationDerating: { free_air: 1, bundled: 0.8, conduit: 0.7, truss_loom: 0.85, floor_ramp: 0.75 },
        notes: 'NEC 210.20 advisory profile',
      },
    ],
    settings: {
      defaultSlackM: 1.5,
      autoVerticalDrop: true,
      defaultStockTableId: 'std-power',
      defaultInstallation: 'free_air',
      defaultProfileId: 'prof-power',
      diagramDenseThreshold: 24,
    },
  };
  recordVersion(draft, 27);

  // v28 adds Wave L Venue V4 authored shell (walls/doors/ceiling) and seating (rows/rake/aisles/wheelchair/removed).
  draft.stage.venue = {
    shell: {
      replaceProcedural: true,
      walls: [
        {
          id: 'AAAA1111-1111-4111-8111-111111111111',
          label: 'North wall',
          x1: -12,
          z1: 12,
          x2: 12,
          z2: 12,
          baseY: 0,
          height: 8,
          thickness: 0.35,
          material: 'plaster',
          openings: [
            {
              id: 'AAAA2222-2222-4222-8222-222222222222',
              kind: 'double_door',
              startOffsetM: 11,
              widthM: 2,
              heightM: 2.4,
              sillM: 0,
              label: 'Main rear doors',
            },
          ],
        },
      ],
      ceiling: {
        heightM: 9.5,
        minX: -12,
        maxX: 12,
        minZ: -8,
        maxZ: 12,
        material: 'acoustic',
      },
    },
    seating: {
      blocks: [
        {
          id: 'AAAA3333-3333-4333-8333-333333333333',
          label: 'Stalls A',
          origin: { x: 0, y: 0, z: 7 },
          yawDeg: 0,
          rows: 4,
          seatsPerRow: 10,
          rowPitchM: 0.95,
          seatPitchM: 0.52,
          risePerRowM: 0.25,
          aisles: [
            { id: 'AAAA4444-4444-4444-8444-444444444444', kind: 'vertical', afterIndex: 5, widthM: 1.2 },
          ],
          wheelchairSpots: [
            { id: 'AAAA5555-5555-4555-8555-555555555555', row: 1, seat: 1, spanSeats: 2, label: 'ADA 1' },
          ],
          removedSeats: [{ row: 4, seat: 10 }],
          materialStyle: 'theatre',
        },
      ],
    },
  };
  recordVersion(draft, 28);

  draft.stage.venue = {
    ...draft.stage.venue,
    sightlines: {
      units: 'm',
      criteria: { grazingMarginM: 0.12 },
      targets: [{ id: 'AAAA6666-6666-4666-8666-666666666666', label: 'Stage Lip', kind: 'stage_lip', x: 0, y: 1.2, z: 4 }],
      viewpoints: [{
        id: 'AAAA7777-7777-4777-8777-777777777777',
        label: 'Row 4 Center',
        posture: 'seated',
        seatRef: { blockId: 'AAAA3333-3333-4333-8333-333333333333', row: 4, seat: 5 },
      }],
    },
    stairs: [{
      id: 'AAAA8888-8888-4888-8888-888888888888',
      label: 'SR Access Stair',
      deckId: 'main-deck',
      edge: 'right',
      offsetAlongEdgeM: 0,
      widthM: 1.2,
    }],
    ramps: [{
      id: 'AAAA9999-9999-4999-8999-999999999999',
      label: 'SL ADA Ramp',
      deckId: 'main-deck',
      edge: 'left',
      offsetAlongEdgeM: 0,
      widthM: 1.2,
      slopeRatio: 12,
    }],
    drapes: [{
      id: 'AAAABBBB-BBBB-4BBB-8BBB-BBBBBBBBBBBB',
      label: 'US Backdrop',
      kind: 'backdrop',
      x1: -6, z1: -4, x2: 6, z2: -4,
      bottomY: 0, heightM: 6,
    }],
  };
  recordVersion(draft, 29);

  draft.stage = {
    ...draft.stage,
    walls: [
      ...draft.stage.walls,
      {
        id: 'floor-led-1',
        label: 'Floor LED',
        x: 0, y: 1.34, z: 0,
        width: 4, height: 3,
        yaw: 0, pitch: -90,
        support: 'floor-supported',
      },
    ],
    av: {
      projectors: [{
        id: 'BBBB1111-1111-4111-8111-111111111111',
        label: 'FOH Projector 1',
        position: { x: 0, y: 5, z: 12 },
        yaw: 180,
        pitch: -10,
        throwRatio: 1.5,
        aspectRatio: 1.778,
        targetWallId: 'main-led',
        mappingId: 'BBBB2222-2222-4222-8222-222222222222',
      }],
      videoMappings: [{
        id: 'BBBB2222-2222-4222-8222-222222222222',
        label: 'Main Canvas',
        source: { mediaName: 'backdrop.mp4' },
        receivers: [{
          id: 'BBBB3333-3333-4333-8333-333333333333',
          wallId: 'floor-led-1',
          crop: { u0: 0, v0: 0, u1: 1, v1: 1 },
          corners: [[0, 0], [1, 0], [1, 1], [0, 1]],
        }],
      }],
    },
  };
  draft.cameraShots = [
    ...(draft.cameraShots ?? []),
    {
      id: 'cam-tele',
      name: 'FOH Tele 200mm',
      position: [0, 3, 25],
      target: [0, 2, 0],
      fov: 6.87,
      sensorWidthMm: 36,
      sensorHeightMm: 24,
      focalLengthMm: 200,
      nearM: 0.5,
      farM: 120,
    },
  ];
  recordVersion(draft, 30);

  // Show v31: Wave O AV relinkable live-capture placeholders & pixel-map preview addressing
  draft.stage.av.videoMappings[0].livePlaceholder = {
    kind: 'camera',
    label: 'Stage Feed A',
  };
  draft.stage.av.pixelMaps = [{
    id: 'A4000000-0000-4000-8000-000000000001',
    label: 'U2/U3 Test Grid',
    source: {
      kind: 'mapping',
      mappingId: draft.stage.av.videoMappings[0].id,
    },
    cols: 4,
    rows: 2,
    colorOrder: 'RGB',
    orientation: 'tl-row',
    serpentine: false,
    fixtureFootprint: { channels: 3, colorOffset: 0 },
    startUniverse: 2,
    startChannel: 505,
    universeBoundaryRule: 'no-split-pixel',
    enabled: true,
  }];
  recordVersion(draft, 31);

  assert.deepEqual([...byVersion.keys()].sort((a, b) => a - b), [...SHOW_SCHEMA_VERSIONS]);
  return byVersion;
}

const fixturesByVersion = await buildAllVersionFixtures();

test('hostile, malformed, oversized, and out-of-range inputs fail before fetching any schema chunk', async (t) => {
  const requested = [];
  __resetShowSchemaStoreForTests(async (v) => {
    requested.push(v);
    return SHOW_SCHEMA_LOADERS[v]();
  });
  t.after(async () => {
    __resetShowSchemaStoreForTests(null);
    await preloadAllShowSchemas();
  });

  const hostilePayloads = [
    ' '.repeat(32 * 1024 * 1024 + 2) + '{}',
    '{not valid json',
    'null',
    '[]',
    '"hello"',
    '42',
    '{}',
    '{"format":"stageforge-show"}',
    '{"format":"stageforge-show","version":"3"}',
    '{"format":"stageforge-show","version":"__proto__"}',
    '{"format":"stageforge-show","version":0}',
    '{"format":"stageforge-show","version":-1}',
    '{"format":"stageforge-show","version":1.5}',
    `{"format":"stageforge-show","version":${LATEST_SHOW_SCHEMA_VERSION + 1}}`,
    '{"format":"stageforge-show","version":999}',
  ];

  for (const raw of hostilePayloads) {
    assert.throws(() => parseShowFile(raw), (err) => err instanceof Error && !(err instanceof ShowSchemaNotReadyError));
    await assert.rejects(
      () => parseShowFileAsync(raw),
      (err) => err instanceof Error && !(err instanceof ShowSchemaNotReadyError) && !(err instanceof ShowSchemaLoadError),
    );
    await preloadShowSchemaForDocumentJson(raw);
  }
  // Rig-only JSON and malformed loose-show versions also trigger zero schema fetches.
  await preloadShowSchemaForDocumentJson(JSON.stringify(RIG_TEMPLATES.club_stage));
  await preloadShowSchemaForDocumentJson('{"format":"stageforge-loose-bundle","version":2,"show":{"version":"__proto__"}}');
  await preloadShowSchemaForDocumentJson('{"format":"stageforge-loose-bundle","version":2,"show":{"version":999}}');

  assert.deepEqual(requested, [], 'no schema loader may be invoked for hostile or rig-only payloads');
});

test('every show version v1..v28 loads only its single schema chunk on demand from a cold store', async (t) => {
  t.after(async () => {
    __resetShowSchemaStoreForTests(null);
    await preloadAllShowSchemas();
  });

  for (const version of SHOW_SCHEMA_VERSIONS) {
    const fixture = fixturesByVersion.get(version);
    assert.ok(fixture, `missing v${version} fixture`);

    // 1) Cold parseShowFileAsync loads ONLY [version].
    const loadedDuringParse = [];
    __resetShowSchemaStoreForTests(async (v) => {
      loadedDuringParse.push(v);
      return SHOW_SCHEMA_LOADERS[v]();
    });
    assert.equal(showSchemasReady([version]), false);
    const reopened = await parseShowFileAsync(fixture.json);
    assert.deepEqual(reopened, fixture.show, `v${version} parseShowFileAsync round-trip`);
    assert.deepEqual(loadedDuringParse, [version], `v${version} parseShowFileAsync must load only v${version}`);
    assert.equal(showSchemasReady([version]), true);
    for (const other of SHOW_SCHEMA_VERSIONS) {
      if (other !== version) {
        assert.equal(showSchemasReady([other]), false, `v${other} must stay unloaded when opening v${version}`);
      }
    }

    // 2) Cold makeShowFileAsync loads ONLY [1, version] for v<=2, or [version] for v>=3.
    const loadedDuringWrite = [];
    __resetShowSchemaStoreForTests(async (v) => {
      loadedDuringWrite.push(v);
      return SHOW_SCHEMA_LOADERS[v]();
    });
    const written = await makeShowFileAsync(...fixture.args);
    assert.deepEqual(written, fixture.show, `v${version} makeShowFileAsync parity`);
    const expectedWriteLoads = version <= 2 ? [2, 1] : [version];
    assert.deepEqual(
      [...loadedDuringWrite].sort((a, b) => a - b),
      [...expectedWriteLoads].sort((a, b) => a - b),
      `v${version} makeShowFileAsync loads only required write schema(s)`,
    );
  }
});

test('ShowSchemaNotReadyError is never swallowed by v1 downgrade, readSavedDesign, or writeSavedDesign', async (t) => {
  t.after(async () => {
    __resetShowSchemaStoreForTests(null);
    await preloadAllShowSchemas();
  });

  // Prepare valid savedDesign payloads across v1..v7 while warm.
  __resetShowSchemaStoreForTests(null);
  await preloadAllShowSchemas();
  const v1Fixture = fixturesByVersion.get(1);
  const v20Fixture = fixturesByVersion.get(20);
  const storageMap = new Map();
  const storage = {
    getItem: (k) => storageMap.get(k) ?? null,
    setItem: (k, v) => { storageMap.set(k, v); },
  };
  savedDesignMod.writeSavedDesign({ current: { rig: v20Fixture.show.rig, stage: v20Fixture.show.stage } }, storage);
  const savedRaw = storageMap.get(savedDesignMod.SAVED_DESIGN_KEY);
  assert.ok(savedRaw);

  // 1) If v2 is loaded but v1 is cold, makeShowFile MUST throw ShowSchemaNotReadyError(1) rather than silently emitting v2!
  __resetShowSchemaStoreForTests((v) => SHOW_SCHEMA_LOADERS[v]());
  await ensureShowSchemas([2]);
  assert.equal(showSchemasReady([2]), true);
  assert.equal(showSchemasReady([1]), false);
  assert.throws(
    () => makeShowFile(...v1Fixture.args),
    (err) => err instanceof ShowSchemaNotReadyError && err.version === 1,
    'v1 downgrade check must never swallow ShowSchemaNotReadyError as a v2 fallback',
  );

  // 2) Cold readSavedDesign returns "schema-unavailable" (NEVER "corrupt" or misleading "inaccessible"), and cold writeSavedDesign throws without overwriting storage.
  __resetShowSchemaStoreForTests((v) => SHOW_SCHEMA_LOADERS[v]());
  const coldRead = savedDesignMod.readSavedDesign(storage);
  assert.equal(coldRead.status, 'schema-unavailable', 'unloaded schema must report schema-unavailable, never corrupt');

  const untouchedMap = new Map([[savedDesignMod.SAVED_DESIGN_KEY, 'sentinel']]);
  assert.throws(
    () => savedDesignMod.writeSavedDesign(
      { current: { rig: v20Fixture.show.rig, stage: v20Fixture.show.stage } },
      { setItem: (k, v) => untouchedMap.set(k, v) },
    ),
    (err) => err instanceof ShowSchemaNotReadyError && err.version === 20,
  );
  assert.equal(untouchedMap.get(savedDesignMod.SAVED_DESIGN_KEY), 'sentinel');

  // 3) Loading just peekSavedDesignSchemaVersions(storage) ([20]) makes readSavedDesign & writeSavedDesign succeed synchronously.
  const peeked = savedDesignMod.peekSavedDesignSchemaVersions(storage);
  assert.deepEqual(peeked, [20]);
  await ensureShowSchemas(peeked);
  const warmRead = savedDesignMod.readSavedDesign(storage);
  assert.equal(warmRead.status, 'ready');
  assert.deepEqual(warmRead.record.current.stage.organization, v20Fixture.show.stage.organization);
});

test('in-flight loads deduplicate, failed chunk loads evict for clean retry, and withShowSchemas runs same-tick when warm', async (t) => {
  t.after(async () => {
    __resetShowSchemaStoreForTests(null);
    await preloadAllShowSchemas();
  });

  let attempts = 0;
  let shouldFail = true;
  __resetShowSchemaStoreForTests(async (v) => {
    attempts += 1;
    await new Promise((r) => setTimeout(r, 5));
    if (shouldFail) throw new Error('Simulated offline chunk 404');
    return SHOW_SCHEMA_LOADERS[v]();
  });

  // Failure wraps in ShowSchemaLoadError and evicts in-flight entry.
  await assert.rejects(
    () => ensureShowSchemas([7]),
    (err) => err instanceof ShowSchemaLoadError && err.version === 7,
  );
  assert.equal(attempts, 1);
  assert.equal(showSchemasReady([7]), false);

  // Retry succeeds and concurrent callers share the single in-flight promise.
  shouldFail = false;
  const v7Json = fixturesByVersion.get(7).json;
  const [, , parsed] = await Promise.all([
    ensureShowSchemas([7]),
    ensureShowSchemas([7]),
    parseShowFileAsync(v7Json),
  ]);
  assert.equal(attempts, 2, 'three concurrent callers must share one in-flight loader call');
  assert.equal(parsed.version, 7);

  // withShowSchemas runs synchronously in the exact same tick when already warm.
  let ranInSameTick = false;
  const directResult = withShowSchemas([7], () => {
    ranInSameTick = true;
    return 'sync-ok';
  });
  assert.equal(ranInSameTick, true);
  assert.equal(directResult, 'sync-ok');

  // warmShowSchemasInPairs caps concurrent loader invocations at <= 2 and stops early when cancelled.
  let pairActive = 0;
  let pairPeak = 0;
  const pairSeen = [];
  __resetShowSchemaStoreForTests(async (v) => {
    pairActive += 1;
    pairPeak = Math.max(pairPeak, pairActive);
    pairSeen.push(v);
    await new Promise((r) => setTimeout(r, 2));
    pairActive -= 1;
    return SHOW_SCHEMA_LOADERS[v]();
  });
  await warmShowSchemasInPairs([1, 2, 3, 4, 5, 6], () => pairSeen.length < 4);
  assert.ok(pairPeak <= 2, `Expected warmShowSchemasInPairs peak concurrency <= 2, got ${pairPeak}`);
  assert.deepEqual(pairSeen.sort((a, b) => a - b), [1, 2, 3, 4]);

  // Bundle, Pitch Viewer, and XR handoff async entry points also load single versions from a cold store.
  const loadedForConsumers = [];
  __resetShowSchemaStoreForTests(async (v) => {
    loadedForConsumers.push(v);
    return SHOW_SCHEMA_LOADERS[v]();
  });
  const v3Stage = fixturesByVersion.get(3).show.stage;
  const v3BundleShow = await makeShowFileAsync(
    Object.values(RIG_TEMPLATES)[0],
    SHOW_CUES,
    INITIAL_SHOW_STATE,
    SHOW_CUES[0].id,
    undefined,
    undefined,
    undefined,
    v3Stage,
  );
  assert.equal(v3BundleShow.version, 3);
  assert.deepEqual(loadedForConsumers, [3]);

  loadedForConsumers.length = 0;
  __resetShowSchemaStoreForTests(async (v) => {
    loadedForConsumers.push(v);
    return SHOW_SCHEMA_LOADERS[v]();
  });
  const bundleBlob = await showBundleMod.createShowBundle(v3BundleShow, new Map());
  const bundleBytes = new Uint8Array(await bundleBlob.arrayBuffer());
  const openedBundle = await showBundleMod.openShowBundle(bundleBytes);
  assert.equal(openedBundle.show.version, 3);
  assert.deepEqual(loadedForConsumers, [3]);

  loadedForConsumers.length = 0;
  __resetShowSchemaStoreForTests(async (v) => {
    loadedForConsumers.push(v);
    return SHOW_SCHEMA_LOADERS[v]();
  });
  const v14Json = fixturesByVersion.get(14).json;
  const viewerDoc = await parseViewerMod.parseViewerSource(v14Json);
  assert.equal(viewerDoc.kind, 'show');
  assert.equal(viewerDoc.file.version, 14);
  assert.deepEqual(loadedForConsumers, [14]);

  loadedForConsumers.length = 0;
  __resetShowSchemaStoreForTests(async (v) => {
    loadedForConsumers.push(v);
    return SHOW_SCHEMA_LOADERS[v]();
  });
  const { sha256 } = await compiler.ssrLoadModule('/src/data/bundleAssets.ts');
  const v23Json = fixturesByVersion.get(23).json;
  const digest = await sha256(new TextEncoder().encode(v23Json));
  const now = Date.now();
  const verified = await xrVerifyMod.verifyXrHandoffRecord(
    {
      format: 'stageforge-xr-handoff',
      version: 1,
      id: 'walk-test-v23',
      createdAt: now,
      expiresAt: now + 60_000,
      showSha256: digest,
      showJson: v23Json,
      assetDigests: [],
    },
    now,
  );
  assert.equal(verified.ok, true);
  assert.equal(verified.parsed.version, 23);
  assert.deepEqual(loadedForConsumers, [23]);
});

test('check-bundle.mjs rejects index.html schema leaks, SSR auto-preload leaks, and missing xrPrecache schema chunks', () => {
  const runGuard = (dir) => {
    try {
      const out = execFileSync(process.execPath, [CHECK_BUNDLE, dir], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      return { ok: true, out };
    } catch (err) {
      return { ok: false, out: String(err.stderr ?? '') + String(err.stdout ?? '') };
    }
  };

  const dir = mkdtempSync(join(tmpdir(), 'sf-sprint43-guard-'));
  try {
    mkdirSync(join(dir, 'assets'), { recursive: true });
    writeFileSync(join(dir, 'xr-show.html'), '<!doctype html><script type="module" src="/assets/xr-show-1.js"></script>');
    writeFileSync(join(dir, 'assets', 'xr-show-1.js'), 'console.log("xr");');

    // 1) Reject $defs in index.html static startup chunk.
    writeFileSync(join(dir, 'index.html'), '<!doctype html><script type="module" src="/assets/index-1.js"></script>');
    writeFileSync(join(dir, 'assets', 'index-1.js'), 'export const schema = { "$defs": {} };');
    let res = runGuard(dir);
    assert.equal(res.ok, false);
    assert.match(res.out, /JSON Schema \(\$defs\) leaked into index\.html static startup chunk/i);

    // 2) Reject per-version show-vN.schema-*.js chunk in index.html static startup closure.
    writeFileSync(join(dir, 'assets', 'show-v24.schema-12345678.js'), 'export default { title: "s" };');
    writeFileSync(join(dir, 'assets', 'index-1.js'), 'import "./show-v24.schema-12345678.js";');
    res = runGuard(dir);
    assert.equal(res.ok, false);
    assert.match(res.out, /Per-version show schema chunk leaked into index\.html static startup closure/i);

    // 3) Reject leaked SSR top-level preload in client showFile-*.js.
    writeFileSync(join(dir, 'assets', 'showFile-12345678.js'), 'export function x(){} if(import.meta.env.SSR){await y();}');
    writeFileSync(join(dir, 'assets', 'index-1.js'), 'import "./showFile-12345678.js";');
    res = runGuard(dir);
    assert.equal(res.ok, false);
    assert.match(res.out, /SSR schema auto-preload leaked into client showFile chunk/i);

    // 4) Reject a missing public schema even if the older versions are present.
    mkdirSync(join(dir, 'schemas'));
    for (const version of SHOW_SCHEMA_VERSIONS.slice(0, -1)) {
      writeFileSync(join(dir, 'schemas', `show-v${version}.schema.json`), '{}');
    }
    writeFileSync(join(dir, 'sw.js'), 'const STAGEFORGE_PWA = {"xrPrecache":[]};');
    res = runGuard(dir);
    assert.equal(res.ok, false);
    assert.ok(res.out.includes(`Missing emitted dist/schemas/show-v${LATEST_SHOW_SCHEMA_VERSION}.schema.json.`));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('QA regressions (C1, H1, M1, L3, L4, L5): cold MVR import & MVR-xchange v1..v6 + third-party, StageDesigner finalizeStage, XR handoff schema-load preservation, withShowSchemas fn error handling, and cold v1/v2 estimate', async (t) => {
  t.after(async () => {
    __resetShowSchemaStoreForTests(null);
    await preloadAllShowSchemas();
  });

  // Build valid MVR archives across payload v1, v4, v5, v6, and a third-party MVR without StageForge UserData.
  await preloadAllShowSchemas();
  const baseV3 = fixturesByVersion.get(3).show;
  const v4Show = fixturesByVersion.get(4).show;
  const v19Show = fixturesByVersion.get(19).show;
  const v20Show = fixturesByVersion.get(20).show;

  const mvrV1 = exportMvr(baseV3.rig, baseV3.stage, '1', v4Show.interchange);
  const mvrV5 = exportMvr(v19Show.rig, v19Show.stage, '1', v19Show.interchange);
  const mvrV6 = exportMvr(v20Show.rig, v20Show.stage, '1', v20Show.interchange);

  // Strip StageForge UserData from mvrV1 XML to produce a clean third-party MVR archive.
  const entries = readArchive(mvrV1);
  const xmlEntry = entries.get('generalscenedescription.xml');
  const thirdPartyXml = utf8.decode(xmlEntry.data).replace(/<UserData>[\s\S]*?<\/UserData>/, '');
  const thirdPartyEntries = [];
  for (const [entryName, val] of entries.entries()) {
    thirdPartyEntries.push({
      name: entryName,
      data: entryName === 'generalscenedescription.xml' ? utf8.encode(thirdPartyXml) : val.data,
    });
  }
  const mvrThirdParty = writeArchive(thirdPartyEntries);

  // M1: Cold importMvr on payload v1 MUST rethrow ShowSchemaNotReadyError (never swallow it as payload-damaged!).
  __resetShowSchemaStoreForTests((v) => SHOW_SCHEMA_LOADERS[v]());
  assert.throws(
    () => importMvr(mvrV1),
    (err) => err instanceof ShowSchemaNotReadyError,
    'cold importMvr on payload v1 must never swallow ShowSchemaNotReadyError as payload-damaged',
  );

  // C1 + L5: Preloading MVR_XCHANGE_SCHEMA_VERSIONS / MVR_IMPORT_SCHEMA_VERSIONS from a cold store succeeds cleanly
  // across payload v1, v5, v6, and third-party MVR with zero payload-damaged warnings.
  const localDesk = {
    rig: baseV3.rig,
    stage: baseV3.stage,
    cues: baseV3.cues,
    look: baseV3.look,
  };
  for (const [label, archive] of [
    ['payload-v1', mvrV1],
    ['payload-v5', mvrV5],
    ['payload-v6', mvrV6],
    ['third-party', mvrThirdParty],
  ]) {
    __resetShowSchemaStoreForTests((v) => SHOW_SCHEMA_LOADERS[v]());
    await ensureShowSchemas(MVR_XCHANGE_SCHEMA_VERSIONS);
    const imported = importMvr(archive);
    assert.equal(
      imported.report.findings.some((f) => f.code === 'payload-damaged'),
      false,
      `${label}: importMvr must not emit payload-damaged when MVR_XCHANGE_SCHEMA_VERSIONS are loaded`,
    );
    const proposal = await createMvrXchangeProposal(
      archive,
      {
        showId: 'show-1',
        localDocumentRevision: 1,
        peerSessionId: 'peer-1',
        commitUuid: '11111111-1111-4111-8111-111111111111',
        fileName: `${label}.mvr`,
        comment: label,
        fileSize: archive.byteLength,
      },
      localDesk,
    );
    assert.equal(
      proposal.report.findings.some((f) => f.code === 'payload-damaged'),
      false,
      `${label}: createMvrXchangeProposal must not emit payload-damaged`,
    );
  }

  // L5: StageDesigner finalizeStage succeeds from a cold store with ONLY STAGE_DESIGNER_SCHEMA_VERSIONS loaded
  // across basic stage (v3), durable IDs (v19), organization (v20), and custom GLB models (v21).
  const v3WithWall = {
    ...baseV3,
    stage: {
      ...baseV3.stage,
      walls: [{ id: 'main-led' }, { id: 'side-led', label: 'Side', x: 3, y: 2, z: -4, yaw: 12, width: 2, height: 1 }],
    },
  };
  const v21Show = fixturesByVersion.get(21).show;
  for (const [label, sample] of [
    ['v3', v3WithWall],
    ['v19', v19Show],
    ['v20', v20Show],
    ['v21', v21Show],
  ]) {
    __resetShowSchemaStoreForTests((v) => SHOW_SCHEMA_LOADERS[v]());
    await ensureShowSchemas(STAGE_DESIGNER_SCHEMA_VERSIONS);
    const finalized = finalizeStage(sample.rig, sample.stage);
    assert.ok(finalized, `StageDesigner finalizeStage must succeed on ${label} with STAGE_DESIGNER_SCHEMA_VERSIONS`);
  }

  // H1: resolveVerifiedCustomWalk preserves audio pins and reports the schema-load error when schema chunk fetch fails,
  // whereas genuinely corrupt showJson unpins audio.
  const { sha256 } = await compiler.ssrLoadModule('/src/data/bundleAssets.ts');
  const v14Json = fixturesByVersion.get(14).json;
  const v14Digest = await sha256(new TextEncoder().encode(v14Json));
  const now = Date.now();
  const handoffRecord = {
    format: 'stageforge-xr-handoff',
    version: 1,
    id: 'walk-h1-regression',
    createdAt: now,
    expiresAt: now + 60_000,
    showSha256: v14Digest,
    showJson: v14Json,
    assetDigests: [],
    audioAssets: [{ name: 'track.wav', sha256: 'a'.repeat(64), byteLength: 1024, mime: 'audio/wav' }],
  };
  let replacePinsCalls = 0;
  const fakeMediaPool = {
    replacePins: async () => { replacePinsCalls += 1; },
    getRecord: async () => null,
  };
  __resetShowSchemaStoreForTests(async () => {
    throw new Error('Simulated 404 after mid-session deploy');
  });
  const loadFailedWalk = await xrVerifyMod.resolveVerifiedCustomWalk(
    handoffRecord.id,
    handoffRecord,
    [],
    handoffRecord.audioAssets,
    fakeMediaPool,
    async () => null,
  );
  assert.equal(replacePinsCalls, 0, 'ShowSchemaLoadError must NOT unpin XR walk audio assets');
  assert.match(loadFailedWalk.fallbackNotice ?? '', /Could not load show format v14/i);

  // L3: withShowSchemas forwards synchronous errors thrown inside fn() to onError on both warm and cold stores.
  __resetShowSchemaStoreForTests((v) => SHOW_SCHEMA_LOADERS[v]());
  let coldCaught = null;
  await withShowSchemas([1], () => {
    throw new Error('inside-fn-cold');
  }, (err) => { coldCaught = err; });
  assert.equal(coldCaught?.message, 'inside-fn-cold');

  let warmCaught = null;
  withShowSchemas([1], () => {
    throw new Error('inside-fn-warm');
  }, (err) => { warmCaught = err; });
  assert.equal(warmCaught?.message, 'inside-fn-warm');

  // L4 & Wave-1 R3: estimateShowFileVersion distinguishes v1 from ALL v2-only fields (movingGroups, cabinets, optics, and v2 laser fields) when cold.
  __resetShowSchemaStoreForTests((v) => SHOW_SCHEMA_LOADERS[v]());
  assert.equal(estimateShowFileVersion(...fixturesByVersion.get(1).args), 1);
  __resetShowSchemaStoreForTests((v) => SHOW_SCHEMA_LOADERS[v]());
  assert.equal(estimateShowFileVersion(...fixturesByVersion.get(2).args), 2);

  const baseV1Show = fixturesByVersion.get(1).show;
  const v2ColdVariants = [
    [
      'ledWall.cabinets',
      {
        ...baseV1Show.rig,
        ledWall: {
          ...baseV1Show.rig.ledWall,
          cabinets: { columns: 8, rows: 4, widthMm: 500, heightMm: 500, pixelsWide: 1024, pixelsHigh: 512 },
        },
      },
      baseV1Show.cues,
      baseV1Show.look,
      baseV1Show.timeline,
    ],
    [
      'fixture.optics',
      {
        ...baseV1Show.rig,
        trussPods: baseV1Show.rig.trussPods.map((pod, idx) => idx === 0
          ? { ...pod, fixtures: pod.fixtures.map((f, fIdx) => fIdx === 0 ? { ...f, optics: { lumens: 18000, beamAngle: 12 } } : f) }
          : pod),
      },
      baseV1Show.cues,
      baseV1Show.look,
      baseV1Show.timeline,
    ],
    [
      'floorFx.optics',
      {
        ...baseV1Show.rig,
        floorFx: baseV1Show.rig.floorFx.map((f, idx) => idx === 0 ? { ...f, optics: { lumens: 9500 } } : f),
      },
      baseV1Show.cues,
      baseV1Show.look,
      baseV1Show.timeline,
    ],
    [
      'look.laser.patternSegments & colorMode custom',
      baseV1Show.rig,
      baseV1Show.cues,
      { ...baseV1Show.look, laser: { ...baseV1Show.look.laser, patternSegments: 48, colorMode: 'custom', colorA: '#ff3366' } },
      baseV1Show.timeline,
    ],
    [
      'cue.state.laser.beamCount < 4',
      baseV1Show.rig,
      baseV1Show.cues.map((c, idx) => idx === 0 ? { ...c, state: { ...c.state, laser: { ...baseV1Show.look.laser, beamCount: 2 } } } : c),
      baseV1Show.look,
      baseV1Show.timeline,
    ],
  ];
  for (const [label, rigArg, cuesArg, lookArg, timelineArg] of v2ColdVariants) {
    __resetShowSchemaStoreForTests((v) => SHOW_SCHEMA_LOADERS[v]());
    assert.equal(
      estimateShowFileVersion(rigArg, cuesArg, lookArg, baseV1Show.activeCueId, baseV1Show.controls, timelineArg, baseV1Show.media),
      2,
      `Cold estimateShowFileVersion must return 2 for v2-only ${label}`,
    );
    const written = await makeShowFileAsync(rigArg, cuesArg, lookArg, baseV1Show.activeCueId, baseV1Show.controls, timelineArg, baseV1Show.media);
    assert.equal(written.version, 2, `makeShowFileAsync must also emit v2 for ${label}`);
  }

  // Wave-1 R2 / Sonnet M1: createDesignerApplyGate invalidates pending async Apply tokens on Cancel/Discard/edit/unmount or second Apply.
  __resetShowSchemaStoreForTests(async (v) => {
    await new Promise((r) => setTimeout(r, 15));
    return SHOW_SCHEMA_LOADERS[v]();
  });
  const gate = createDesignerApplyGate();
  let appliedCalls = 0;
  const token1 = gate.begin();
  const pending1 = withShowSchemas([18], () => {
    if (!gate.isActive(token1)) return;
    gate.invalidate();
    appliedCalls += 1;
  });
  // Simulate user clicking Cancel -> Discard before schema v18 finishes loading.
  gate.invalidate();
  assert.equal(gate.isActive(token1), false);
  await pending1;
  assert.equal(appliedCalls, 0, 'Discarded StageDesigner Apply continuation must never invoke onChange');

  // Superseding token invalidates earlier token and auto-invalidates once consumed.
  const tokenA = gate.begin();
  const tokenB = gate.begin();
  assert.equal(gate.isActive(tokenA), false);
  assert.equal(gate.isActive(tokenB), true);
  gate.invalidate();
  assert.equal(gate.isActive(tokenB), false);
});

test('performer roles select v26 and survive cold local-design recovery', async (t) => {
  t.after(() => __resetShowSchemaStoreForTests(null));
  const fixture = fixturesByVersion.get(26);
  const old = fixturesByVersion.get(25).show;
  const { stage, rig, crowd } = fixture.show;
  const design = { current: { stage, rig, crowd } };
  let stored;
  const storage = { setItem: (_key, value) => { stored = value; }, getItem: () => stored };
  __resetShowSchemaStoreForTests(null);
  assert.deepEqual(showFileMod.savedDesignRecordSchemaVersions(design), [26]);
  await ensureShowSchemas([26]);
  showFileMod.writeSavedDesign(design, storage);
  assert.equal(JSON.parse(stored).version, 9);
  __resetShowSchemaStoreForTests(null);
  assert.deepEqual(showFileMod.peekSavedDesignSchemaVersions(storage), [26]);
  await ensureShowSchemas([26]);
  assert.deepEqual(showFileMod.readSavedDesign(storage), { status: 'ready', record: { ...design, previous: undefined } });

  const oldPerformerShow = { ...fixture.show, version: old.version, $schema: old.$schema };
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(oldPerformerShow)), /models\[1\]\.role/);
  const variant = structuredClone(fixture.show);
  variant.stage.layout.models[1].role = 'unsupported';
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(variant)), /models\[1\]\.role/);
  variant.stage.layout.models[1].role = 'performer';
  variant.stage.layout.models[1].sourceUnit = 'cm';
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(variant)), /models\[1\]\.sourceUnit/);
  variant.stage.layout.models[1].sourceUnit = 'm';
  delete variant.stage.layout.models[1].role;
  const args = structuredClone(fixture.args);
  args[7] = variant.stage;
  assert.equal((await makeShowFileAsync(...args)).version, 25);

  // Wave G uses the same schema for Sprint 52's audience members.
  const audience = structuredClone(args[9]);
  const customPerson = { assetSha256: 'c'.repeat(64), farAssetSha256: 'd'.repeat(64) };
  const floor = resolveCrowdLayout(rig, audience).placements.find(placement => placement.pose === 'standing');
  assert.ok(floor);
  audience.placements.push({
    id: 'guest-audience', modelId: 'stageforge-human-v1', yaw: 0, pose: 'standing',
    position: { x: floor.x, y: 0, z: floor.z }, customPerson,
  });
  const editedAudience = withCrowdModelMix(audience, 'original-trio');
  assert.notDeepEqual(editedAudience.zones, audience.zones);
  args[9] = editedAudience;
  const audienceShow = await makeShowFileAsync(...args);
  assert.equal(audienceShow.version, 26);
  assert.deepEqual((await parseShowFileAsync(JSON.stringify(audienceShow))).crowd.placements[0].customPerson, customPerson);
  assert.deepEqual(showFileMod.savedDesignRecordSchemaVersions({ current: { rig, crowd: audience } }), [26]);
  const withOldVersion = { ...audienceShow, version: old.version, $schema: old.$schema };
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(withOldVersion)), /customPerson/);
  audienceShow.crowd.placements[0].customPerson.farAssetSha256 = 'invalid';
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(audienceShow)), /farAssetSha256/);
});

test('cableBook selects v27 with write-lowest omission and lazy semantic checks on cold load', async (t) => {
  t.after(() => __resetShowSchemaStoreForTests(null));
  const v27 = fixturesByVersion.get(27);
  const v26 = fixturesByVersion.get(26);

  // Write-lowest: empty cableBook omits field and stays v26.
  __resetShowSchemaStoreForTests(null);
  const emptyArgs = structuredClone(v27.args);
  emptyArgs[12] = { devices: [], runs: [] };
  const stripped = await makeShowFileAsync(...emptyArgs);
  assert.equal(stripped.version, 26);
  assert.equal(stripped.cableBook, undefined);

  // Cold parse of v27 rejects v26 downgrade containing cableBook.
  __resetShowSchemaStoreForTests(null);
  const downgraded = { ...v27.show, version: v26.show.version, $schema: v26.show.$schema };
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(downgraded)), /cableBook/);

  // Cold parse of v27 executes lazy semantic validator attached in showSchemaLoaders.
  __resetShowSchemaStoreForTests(null);
  const dupDevice = structuredClone(v27.show);
  dupDevice.cableBook.devices.push(structuredClone(dupDevice.cableBook.devices[0]));
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(dupDevice)), /duplicates another cable device ID/);
});

test('stage.venue selects v28 with write-lowest omission and chains cableBook + venue checks on cold load', async (t) => {
  t.after(async () => {
    __resetShowSchemaStoreForTests(null);
    await preloadAllShowSchemas();
  });
  const v28 = fixturesByVersion.get(28);
  const v27 = fixturesByVersion.get(27);

  // Write-lowest: empty stage.venue container strips cleanly and stays v27.
  __resetShowSchemaStoreForTests(null);
  const emptyArgs = structuredClone(v28.args);
  emptyArgs[7] = { ...emptyArgs[7], venue: { shell: { walls: [] }, seating: { blocks: [] } } };
  const stripped = await makeShowFileAsync(...emptyArgs);
  assert.equal(stripped.version, 27);
  assert.equal(stripped.stage?.venue, undefined);

  // Cold parse rejects v27 downgrade containing stage.venue.
  __resetShowSchemaStoreForTests(null);
  const downgraded = { ...v28.show, version: v27.show.version, $schema: v27.show.$schema };
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(downgraded)), /venue/);

  // Cold parse of v28 chains BOTH cableBook and venue semantic checks.
  __resetShowSchemaStoreForTests(null);
  const badCable = structuredClone(v28.show);
  badCable.cableBook.devices.push(structuredClone(badCable.cableBook.devices[0]));
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(badCable)), /duplicates another cable device ID/);

  __resetShowSchemaStoreForTests(null);
  const badVenue = structuredClone(v28.show);
  badVenue.stage.venue.shell.walls[0].openings.push(structuredClone(badVenue.stage.venue.shell.walls[0].openings[0]));
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(badVenue)), /duplicates another show ID/);
});

test('Venue V5 selects v29 with write-lowest omission and lazy V5 semantic validation on cold load', async (t) => {
  t.after(async () => {
    __resetShowSchemaStoreForTests(null);
    await preloadAllShowSchemas();
  });
  const v29 = fixturesByVersion.get(29);
  const v28 = fixturesByVersion.get(28);

  // Write-lowest: empty V5 fields strip cleanly and stay v28.
  __resetShowSchemaStoreForTests(null);
  const emptyV5Args = structuredClone(v29.args);
  emptyV5Args[7] = {
    ...emptyV5Args[7],
    venue: {
      shell: emptyV5Args[7].venue.shell,
      seating: emptyV5Args[7].venue.seating,
      sightlines: { criteria: {}, targets: [], viewpoints: [] },
      stairs: [],
      ramps: [],
      drapes: [],
    },
  };
  const stripped = await makeShowFileAsync(...emptyV5Args);
  assert.equal(stripped.version, 28);
  assert.equal(stripped.stage?.venue?.sightlines, undefined);
  assert.equal(stripped.stage?.venue?.stairs, undefined);

  // Cold parse rejects v28 downgrade containing V5 fields.
  __resetShowSchemaStoreForTests(null);
  const downgraded = { ...v29.show, version: v28.show.version, $schema: v28.show.$schema };
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(downgraded)), /sightlines|stairs|ramps|drapes/);

  // Cold parse of v29 enforces XOR rules in lazy semantic validator.
  __resetShowSchemaStoreForTests(null);
  const badVp = structuredClone(v29.show);
  badVp.stage.venue.sightlines.viewpoints[0].position = { x: 0, y: 0, z: 8 };
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(badVp)), /exactly one of seatRef, wheelchairSpotId, or position/);
});

test('Wave N AV & camera optics selects v30 with write-lowest omission and lazy v30 semantic validation on cold load', async (t) => {
  t.after(async () => {
    __resetShowSchemaStoreForTests(null);
    await preloadAllShowSchemas();
  });
  const v30 = fixturesByVersion.get(30);
  const v29 = fixturesByVersion.get(29);

  // Write-lowest: zero pitch/roll + empty stage.av + standard >=15° camera shots stay v29.
  __resetShowSchemaStoreForTests(null);
  const emptyAvArgs = structuredClone(v29.args);
  emptyAvArgs[7] = {
    ...emptyAvArgs[7],
    walls: emptyAvArgs[7].walls.map((w) => ({ ...w, pitch: 0, roll: 0 })),
    av: { projectors: [], videoMappings: [] },
  };
  const stripped = await makeShowFileAsync(...emptyAvArgs);
  assert.equal(stripped.version, 29);
  assert.equal(stripped.stage?.av, undefined);
  assert.equal(stripped.stage?.walls.every((w) => w.pitch === undefined && w.roll === undefined), true);

  // Cold parse rejects v29 downgrade containing v30 fields.
  __resetShowSchemaStoreForTests(null);
  const downgraded = { ...v30.show, version: v29.show.version, $schema: v29.show.$schema };
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(downgraded)), /pitch|av|fov|sensorWidthMm/);

  // Cold parse of v30 enforces non-convex quad rejection & lens-FOV consistency in lazy avValidate.
  __resetShowSchemaStoreForTests(null);
  const badQuad = structuredClone(v30.show);
  badQuad.stage.av.videoMappings[0].receivers[0].corners = [[0, 0], [1, 1], [1, 0], [0, 1]]; // bowtie
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(badQuad)), /convex/);

  __resetShowSchemaStoreForTests(null);
  const badLens = structuredClone(v30.show);
  badLens.cameraShots.find((s) => s.id === 'cam-tele').fov = 25; // mismatch vs 200mm / 24mm = 6.87°
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(badLens)), /within 0\.05°/);

  __resetShowSchemaStoreForTests(null);
  const badNearFar = structuredClone(v30.show);
  const teleShot = badNearFar.cameraShots.find((s) => s.id === 'cam-tele');
  teleShot.nearM = 40;
  teleShot.farM = 20;
  await assert.rejects(() => parseShowFileAsync(JSON.stringify(badNearFar)), /strictly less than farM/);
});
