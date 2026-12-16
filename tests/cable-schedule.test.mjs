import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const compiler = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => compiler.close());

const {
  buildCableSchedule,
  CABLE_SCHEDULE_CSV_HEADERS,
  CABLE_SCHEDULE_CSV_SUFFIX,
  CABLE_SCHEDULE_SENTINEL,
  cableScheduleCsv,
  hasCableScheduleContent,
} = await compiler.ssrLoadModule('/src/data/cableSchedule.ts');
const {
  buildShowPaperwork,
  hasPaperworkCableSection,
  resolvePaperworkBookSections,
} = await compiler.ssrLoadModule('/src/data/showPaperwork.ts');
const { buildPlotPlan } = await compiler.ssrLoadModule('/src/data/plotPlan.ts');
const { CABLE_DEVICE_PRESETS } = await compiler.ssrLoadModule('/src/data/cableBook.ts');
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');

function parseCsvRows(text) {
  const clean = text.startsWith('\uFEFF') ? text.slice(1) : text;
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i];
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && clean[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

test('G3 logical Production Book sheet numbering covers empty, commissioning-only, cable-only, and combined books independently of printed pages', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const paperwork = buildShowPaperwork(rig, undefined, []);

  // 1) Empty book (no cables, no commissioning): 6 logical sheets.
  const emptySections = resolvePaperworkBookSections({ hasCables: false, hasCommissioning: false });
  assert.deepEqual(
    emptySections.map((s) => `${s.id}:${s.sheetLabel}`),
    [
      'plot:Sheet 1 of 6',
      'patch:Sheet 2 of 6',
      'instrument:Sheet 3 of 6',
      'hookup:Sheet 4 of 6',
      'power:Sheet 5 of 6',
      'cues:Sheet 6 of 6',
    ],
  );
  const emptyPlot = buildPlotPlan(paperwork, rig, undefined, {
    paper: 'a4',
    sheetNumber: emptySections[0].sheetNumber,
    totalSheets: emptySections.length,
  });
  assert.equal(emptyPlot.titleBlock.sheetLabel, 'Sheet 1 of 6');

  // 2) Commissioning-only book: 7 logical sheets (commissioning = Sheet 7 of 7).
  const commOnly = resolvePaperworkBookSections({ hasCables: false, hasCommissioning: true });
  assert.equal(commOnly.length, 7);
  assert.equal(commOnly[6].id, 'commissioning');
  assert.equal(commOnly[6].sheetLabel, 'Sheet 7 of 7');

  // 3) Cable-only book: devices only = 7 sheets; with runs = 8 sheets (cables = 7, cableDiagrams = 8).
  const cableOnly = resolvePaperworkBookSections({ hasCables: true, hasCommissioning: false });
  assert.equal(cableOnly.length, 7);
  assert.equal(cableOnly[6].id, 'cables');
  assert.equal(cableOnly[6].sheetLabel, 'Sheet 7 of 7');

  const cableWithDiagrams = resolvePaperworkBookSections({ hasCables: true, hasCableDiagrams: true, hasCommissioning: false });
  assert.equal(cableWithDiagrams.length, 8);
  assert.equal(cableWithDiagrams[6].id, 'cables');
  assert.equal(cableWithDiagrams[6].sheetLabel, 'Sheet 7 of 8');
  assert.equal(cableWithDiagrams[7].id, 'cableDiagrams');
  assert.equal(cableWithDiagrams[7].sheetLabel, 'Sheet 8 of 8');

  // 4) Combined book (cables + diagrams + commissioning): 9 logical sheets (`cables` = 7, `cableDiagrams` = 8, `commissioning` = 9).
  const combined = resolvePaperworkBookSections({ hasCables: true, hasCableDiagrams: true, hasCommissioning: true });
  assert.equal(combined.length, 9);
  assert.equal(combined[6].id, 'cables');
  assert.equal(combined[6].sheetLabel, 'Sheet 7 of 9');
  assert.equal(combined[7].id, 'cableDiagrams');
  assert.equal(combined[7].sheetLabel, 'Sheet 8 of 9');
  assert.equal(combined[8].id, 'commissioning');
  assert.equal(combined[8].sheetLabel, 'Sheet 9 of 9');

  const combinedPlotLetter = buildPlotPlan(paperwork, rig, undefined, {
    paper: 'letter',
    sheetNumber: combined[0].sheetNumber,
    totalSheets: combined.length,
  });
  assert.equal(combinedPlotLetter.titleBlock.sheetLabel, 'Sheet 1 of 9');
  assert.equal(combinedPlotLetter.paper, 'letter');

  // Empty vs populated cableBook predicates stay aligned across showPaperwork & cableSchedule.
  assert.equal(hasCableScheduleContent(undefined), false);
  assert.equal(hasPaperworkCableSection({ devices: [], runs: [] }), false);
  const dev = CABLE_DEVICE_PRESETS.find((p) => p.id === 'power_distro').create('10000000-0000-4000-8000-000000000001');
  assert.equal(hasCableScheduleContent({ devices: [dev], runs: [] }), true);
  assert.equal(hasPaperworkCableSection({ devices: [dev], runs: [] }), true);

  // Even a 120-run schedule spanning multiple physical printed pages remains ONE logical sheet (`Sheet 7 of 8`).
  const manyRuns = Array.from({ length: 120 }, (_, i) => ({
    id: `11000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    cableNumber: `C-${i + 1}`,
    signal: 'dmx512',
  }));
  const largeSchedule = buildCableSchedule(rig, undefined, { devices: [dev], runs: manyRuns });
  assert.equal(largeSchedule.rows.length, 120);
  assert.equal(largeSchedule.rows[0].cableNumber, 'C-1');
  assert.equal(largeSchedule.rows[1].cableNumber, 'C-2');
  assert.equal(largeSchedule.rows[9].cableNumber, 'C-10');
  assert.equal(resolvePaperworkBookSections({ hasCables: largeSchedule.hasAuthoredContent, hasCommissioning: true }).length, 8);
});

test('G3 canonical sort order is deterministic regardless of input order and emits identical CSV bytes across callers', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const distro = CABLE_DEVICE_PRESETS.find((p) => p.id === 'power_distro').create('20000000-0000-4000-8000-000000000001');
  const consoleDev = CABLE_DEVICE_PRESETS.find((p) => p.id === 'lighting_console').create('20000000-0000-4000-8000-000000000002');
  const sw1 = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('20000000-0000-4000-8000-000000000003');
  const sw2 = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('20000000-0000-4000-8000-000000000004');
  distro.position = { x: 0, y: 1, z: 0 };
  consoleDev.position = { x: 0, y: 1, z: 12 };
  sw1.position = { x: 2, y: 1, z: 0 };
  sw2.position = { x: 8, y: 1, z: 0 };

  const runs = [
    {
      id: '21000000-0000-4000-8000-000000000001',
      cableNumber: 'NET-10',
      label: 'FOH Trunk 10',
      diagramGroup: 'FOH',
      signal: 'sacn_artnet',
      from: { target: `device:${sw1.id}`, portId: 'eth-1' },
      to: { target: `device:${sw2.id}`, portId: 'eth-1' },
    },
    {
      id: '21000000-0000-4000-8000-000000000002',
      cableNumber: 'DMX-2',
      label: 'Truss A Feed',
      diagramGroup: 'Truss 2',
      signal: 'dmx512',
      from: { target: `device:${consoleDev.id}`, portId: 'dmx-a' },
      to: { target: 'device:99999999-9999-4999-8999-999999999999', portId: 'dmx-in', labelSnapshot: 'Removed Mover' },
    },
    {
      id: '21000000-0000-4000-8000-000000000003',
      cableNumber: 'PWR-1',
      label: 'Console Power',
      diagramGroup: 'FOH',
      signal: 'power_ac_1p',
      from: { target: `device:${distro.id}`, portId: 'out-1' },
      to: { target: `device:${consoleDev.id}`, portId: 'power-in' },
      gaugeAwg: 12,
    },
    {
      id: '21000000-0000-4000-8000-000000000004',
      cableNumber: 'NET-2',
      label: 'FOH Trunk 2',
      diagramGroup: 'FOH',
      signal: 'sacn_artnet',
      from: { target: `device:${sw1.id}`, portId: 'eth-2' },
      to: { target: `device:${sw2.id}`, portId: 'eth-2' },
    },
  ];

  const bookA = { devices: [distro, consoleDev, sw1, sw2], runs };
  const bookB = { devices: [distro, consoleDev, sw1, sw2], runs: [...runs].reverse() };

  const schedA = buildCableSchedule(rig, undefined, bookA);
  const schedB = buildCableSchedule(rig, undefined, bookB);

  // Power -> DMX -> Network (NET-2 before NET-10 via numeric collation!).
  assert.deepEqual(
    schedA.rows.map((r) => r.cableNumber),
    ['PWR-1', 'DMX-2', 'NET-2', 'NET-10'],
  );
  assert.deepEqual(schedA.rows.map((r) => r.rowNumber), [1, 2, 3, 4]);
  assert.equal(schedA.rows[1].toTarget, '[Dangling] Removed Mover');
  assert.equal(schedA.rows[1].status, 'ERROR');
  assert.ok(schedA.pullSummary.length >= 2);

  // Reversed input order emits byte-for-byte identical CSV!
  const csvA = cableScheduleCsv(schedA);
  const csvB = cableScheduleCsv(schedB);
  assert.equal(csvA, csvB);
  assert.equal(csvA.startsWith('\uFEFF'), true);
  assert.ok(csvA.includes('\r\n'));
  assert.equal(CABLE_SCHEDULE_SENTINEL, 'stageforge.cableSchedule.v1');
  assert.equal(CABLE_SCHEDULE_CSV_SUFFIX, 'cable-schedule.csv');
});

test('G3 CSV neutralizes formula-like labels, preserves RFC 4180 quoting and long names, and desktop exportsBySuffix registers .cable-schedule.csv', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const longName = 'Stage Left Overhead Moving-Head Distribution Box ' + 'X'.repeat(55);
  const devA = {
    id: '30000000-0000-4000-8000-000000000001',
    name: '=HYPERLINK("http://bad","Click"), "Quoted"',
    role: 'infrastructure',
    category: 'other',
    department: 'other',
    position: { x: 0, y: 1, z: 0 },
    ports: [{ id: 'out-1', label: '+OUT, "1"', connector: 'xlr5_f', signal: 'dmx512', direction: 'out' }],
  };
  const devB = {
    id: '30000000-0000-4000-8000-000000000002',
    name: longName,
    role: 'infrastructure',
    category: 'other',
    department: 'other',
    position: { x: 10, y: 1, z: 0 },
    ports: [{ id: 'in-1', label: '-IN', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' }],
  };

  const book = {
    devices: [devA, devB],
    runs: [
      {
        id: '31000000-0000-4000-8000-000000000001',
        cableNumber: '=C1',
        label: '@SUM(A1:A5), "Main"',
        diagramGroup: '  +GroupA',
        media: '\u200B=Belden 9842',
        signal: 'dmx512',
        from: { target: `device:${devA.id}`, portId: 'out-1' },
        to: { target: `device:${devB.id}`, portId: 'in-1' },
        notes: '-Check polarity, "pin 2/3"',
      },
    ],
  };

  const schedule = buildCableSchedule(rig, undefined, book);
  const csv = cableScheduleCsv(schedule);
  const parsed = parseCsvRows(csv);

  assert.deepEqual(parsed[0], [...CABLE_SCHEDULE_CSV_HEADERS]);
  assert.equal(parsed.length, 2);
  const row = parsed[1];
  const col = (name) => row[CABLE_SCHEDULE_CSV_HEADERS.indexOf(name)];

  assert.equal(col('Row #'), '1');
  assert.equal(col('Cable #'), "'=C1");
  assert.equal(col('Label'), "'@SUM(A1:A5), \"Main\"");
  assert.equal(col('Diagram Group'), "'  +GroupA");
  assert.equal(col('From Target'), "'=HYPERLINK(\"http://bad\",\"Click\"), \"Quoted\"");
  assert.equal(col('From Port'), "'+OUT, \"1\"");
  assert.equal(col('To Target'), longName);
  assert.equal(col('To Port'), "'-IN");
  assert.equal(col('Media'), "'\u200B=Belden 9842");
  assert.equal(col('Notes'), "'-Check polarity, \"pin 2/3\"");

  // Verify Electron main.cjs registers `.cable-schedule.csv` inside `exportsBySuffix`.
  const desktopMain = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  assert.match(desktopMain, /\['\.cable-schedule\.csv',\s*'Export cable schedule'/);
});
