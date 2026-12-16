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
  buildCableDiagrams,
  CABLE_DIAGRAM_DENSE_EDGE_LIMIT,
  CABLE_DIAGRAMS_SENTINEL,
  CABLE_DIAGRAMS_SVG_SUFFIX,
  cableDiagramsSvg,
} = await compiler.ssrLoadModule('/src/data/cableDiagrams.ts');
const {
  buildCableSchedule,
  CABLE_SCHEDULE_CSV_HEADERS,
  cableScheduleCsv,
} = await compiler.ssrLoadModule('/src/data/cableSchedule.ts');
const { CABLE_DEVICE_PRESETS } = await compiler.ssrLoadModule('/src/data/cableBook.ts');
const { RIG_TEMPLATES } = await compiler.ssrLoadModule('/src/data/presets.ts');

function unescapeXml(raw) {
  return raw
    .replaceAll('&apos;', "'")
    .replaceAll('&quot;', '"')
    .replaceAll('&gt;', '>')
    .replaceAll('&lt;', '<')
    .replaceAll('&amp;', '&');
}

function parseSvgEdges(svg) {
  const edges = [];
  const re = /data-cable-edge="([^"]*)"\s+data-from-target="([^"]*)"\s+data-from-port="([^"]*)"\s+data-to-target="([^"]*)"\s+data-to-port="([^"]*)"/g;
  let match;
  while ((match = re.exec(svg)) !== null) {
    edges.push({
      runId: unescapeXml(match[1]),
      fromTarget: unescapeXml(match[2]),
      fromPort: unescapeXml(match[3]),
      toTarget: unescapeXml(match[4]),
      toPort: unescapeXml(match[5]),
    });
  }
  return edges;
}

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
        } else inQuotes = false;
      } else field += ch;
    } else if (ch === '"') inQuotes = true;
    else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && clean[i + 1] === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else field += ch;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function makeDevice(id, name, ports) {
  return {
    id,
    name,
    role: 'infrastructure',
    category: 'other',
    department: 'other',
    position: { x: 0, y: 1, z: 0 },
    ports,
  };
}

test('G3 branching and cyclic Power, DMX, Network, and AV diagrams are deterministic and match CSV endpoints exactly', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);

  // Branching DMX (Console -> Opto-Splitter -> 2 branches).
  const consoleDev = CABLE_DEVICE_PRESETS.find((p) => p.id === 'lighting_console').create('10000000-0000-4000-8000-000000000001');
  const splitter = CABLE_DEVICE_PRESETS.find((p) => p.id === 'dmx_splitter').create('10000000-0000-4000-8000-000000000002');
  const dmxLoadA = makeDevice('10000000-0000-4000-8000-000000000003', 'SR Wash Bank', [
    { id: 'in', label: 'DMX In', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
  ]);
  const dmxLoadB = makeDevice('10000000-0000-4000-8000-000000000004', 'SL Beam Bank', [
    { id: 'in', label: 'DMX In', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
  ]);

  // Cyclic Power (Distro -> Box -> Distro invalid power loop + branch).
  const distro = CABLE_DEVICE_PRESETS.find((p) => p.id === 'power_distro').create('20000000-0000-4000-8000-000000000001');
  const pwrBox = makeDevice('20000000-0000-4000-8000-000000000002', 'Stage Power Box', [
    { id: 'in', label: 'Power In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in' },
    { id: 'thru', label: 'Power Thru', connector: 'powercon_true1_out', signal: 'power_ac_1p', direction: 'thru' },
  ]);

  // Cyclic Network Ring (SW1 -> SW2 -> SW3 -> SW1).
  const sw1 = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('30000000-0000-4000-8000-000000000001');
  const sw2 = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('30000000-0000-4000-8000-000000000002');
  const sw3 = CABLE_DEVICE_PRESETS.find((p) => p.id === 'network_switch').create('30000000-0000-4000-8000-000000000003');
  sw1.name = 'SW1'; sw2.name = 'SW2'; sw3.name = 'SW3';

  // Branching AV (Video Processor -> SDI Monitor + HDMI Projector).
  const vidProc = makeDevice('40000000-0000-4000-8000-000000000001', 'Novastar Processor', [
    { id: 'sdi-out', label: 'SDI Out 1', connector: 'bnc_sdi', signal: 'video_sdi', direction: 'out' },
    { id: 'hdmi-out', label: 'HDMI Out', connector: 'hdmi', signal: 'video_hdmi', direction: 'out' },
  ]);
  const sdiMon = makeDevice('40000000-0000-4000-8000-000000000002', 'FOH Confidence Monitor', [
    { id: 'sdi-in', label: 'SDI In', connector: 'bnc_sdi', signal: 'video_sdi', direction: 'in' },
  ]);
  const hdmiProj = makeDevice('40000000-0000-4000-8000-000000000003', 'Center Projector', [
    { id: 'hdmi-in', label: 'HDMI In', connector: 'hdmi', signal: 'video_hdmi', direction: 'in' },
  ]);

  const devices = [consoleDev, splitter, dmxLoadA, dmxLoadB, distro, pwrBox, sw1, sw2, sw3, vidProc, sdiMon, hdmiProj];
  const runs = [
    // Power cycle
    { id: '50000000-0000-4000-8000-000000000001', cableNumber: 'P-1', signal: 'power_ac_1p', from: { target: `device:${distro.id}`, portId: 'out-1' }, to: { target: `device:${pwrBox.id}`, portId: 'in' } },
    { id: '50000000-0000-4000-8000-000000000002', cableNumber: 'P-2', signal: 'power_ac_1p', from: { target: `device:${pwrBox.id}`, portId: 'thru' }, to: { target: `device:${distro.id}`, portId: 'out-2' } },
    // DMX branching
    { id: '51000000-0000-4000-8000-000000000001', cableNumber: 'D-1', signal: 'dmx512', from: { target: `device:${consoleDev.id}`, portId: 'dmx-a' }, to: { target: `device:${splitter.id}`, portId: 'dmx-in' } },
    { id: '51000000-0000-4000-8000-000000000002', cableNumber: 'D-2', signal: 'dmx512', from: { target: `device:${splitter.id}`, portId: 'out-1' }, to: { target: `device:${dmxLoadA.id}`, portId: 'in' } },
    { id: '51000000-0000-4000-8000-000000000003', cableNumber: 'D-3', signal: 'dmx512', from: { target: `device:${splitter.id}`, portId: 'out-2' }, to: { target: `device:${dmxLoadB.id}`, portId: 'in' } },
    // Network ring
    { id: '52000000-0000-4000-8000-000000000001', cableNumber: 'N-1', signal: 'sacn_artnet', from: { target: `device:${sw1.id}`, portId: 'eth-1' }, to: { target: `device:${sw2.id}`, portId: 'eth-1' }, redundancy: { id: 'main-ring', kind: 'ring' } },
    { id: '52000000-0000-4000-8000-000000000002', cableNumber: 'N-2', signal: 'sacn_artnet', from: { target: `device:${sw2.id}`, portId: 'eth-2' }, to: { target: `device:${sw3.id}`, portId: 'eth-1' }, redundancy: { id: 'main-ring', kind: 'ring' } },
    { id: '52000000-0000-4000-8000-000000000003', cableNumber: 'N-3', signal: 'sacn_artnet', from: { target: `device:${sw3.id}`, portId: 'eth-2' }, to: { target: `device:${sw1.id}`, portId: 'eth-2' }, redundancy: { id: 'main-ring', kind: 'ring' } },
    // AV branching
    { id: '53000000-0000-4000-8000-000000000001', cableNumber: 'V-1', signal: 'video_sdi', from: { target: `device:${vidProc.id}`, portId: 'sdi-out' }, to: { target: `device:${sdiMon.id}`, portId: 'sdi-in' } },
    { id: '53000000-0000-4000-8000-000000000002', cableNumber: 'V-2', signal: 'video_hdmi', from: { target: `device:${vidProc.id}`, portId: 'hdmi-out' }, to: { target: `device:${hdmiProj.id}`, portId: 'hdmi-in' } },
  ];

  const bookA = { devices, runs };
  const bookB = { devices: [...devices].reverse(), runs: [...runs].reverse() };

  const schedA = buildCableSchedule(rig, undefined, bookA);
  const csvRows = parseCsvRows(cableScheduleCsv(schedA)).slice(1);
  const diagramsA = buildCableDiagrams(rig, undefined, bookA, { monochrome: true }, schedA);
  const diagramsB = buildCableDiagrams(rig, undefined, bookB, { monochrome: true });

  // All 4 standard domains present and in canonical order!
  assert.deepEqual(diagramsA.domains.map((d) => d.domain), ['power', 'dmx', 'network', 'av']);
  assert.ok(diagramsA.domains.every((d) => d.mode === 'graph'));
  // Power loop and Network ring each detect cyclic links cleanly without looping infinitely!
  assert.ok(diagramsA.domains.find((d) => d.domain === 'power').cycleEdgeCount >= 1);
  assert.ok(diagramsA.domains.find((d) => d.domain === 'network').cycleEdgeCount >= 1);
  // DMX branches across 3 layers: Console (0) -> Opto-Splitter (1) -> SR/SL banks (2)!
  const dmxDom = diagramsA.domains.find((d) => d.domain === 'dmx');
  assert.equal(dmxDom.layerCount, 3);

  const svgA = cableDiagramsSvg(diagramsA, { paper: 'a4', generatedDate: '2026-12-16', sheetLabel: 'Sheet 8 of 9' });
  const svgB = cableDiagramsSvg(diagramsB, { paper: 'a4', generatedDate: '2026-12-16', sheetLabel: 'Sheet 8 of 9' });
  assert.equal(svgA, svgB, 'Reversed device/run ordering must produce byte-for-byte identical SVG');
  assert.ok(svgA.includes(CABLE_DIAGRAMS_SENTINEL));

  // Verify EVERY SVG edge matches CSV From/To Target & Port EXACTLY!
  const svgEdges = parseSvgEdges(svgA);
  assert.equal(svgEdges.length, csvRows.length);
  const idx = (h) => CABLE_SCHEDULE_CSV_HEADERS.indexOf(h);
  const csvEndpoints = csvRows.map((r) => ({
    fromTarget: r[idx('From Target')],
    fromPort: r[idx('From Port')],
    toTarget: r[idx('To Target')],
    toPort: r[idx('To Port')],
  }));
  const svgEndpoints = svgEdges.map(({ fromTarget, fromPort, toTarget, toPort }) => ({
    fromTarget,
    fromPort,
    toTarget,
    toPort,
  }));
  assert.deepEqual(svgEndpoints, csvEndpoints);
});

test('G3 dense topology triggers automatic text/table fallback, escapes hostile SVG labels, and registers .cable-diagrams.svg in desktop main.cjs', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);
  const count = CABLE_DIAGRAM_DENSE_EDGE_LIMIT + 7; // 55 runs > 48 dense limit
  const devices = [];
  const runs = [];
  for (let i = 0; i <= count; i++) {
    devices.push(makeDevice(
      `60000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      i === 0 ? 'Console <script>&"hostile"' : `Fixture Node ${i}`,
      [
        { id: 'in', label: 'DMX In', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
        { id: 'thru', label: 'DMX Thru', connector: 'xlr5_f', signal: 'dmx512', direction: 'thru' },
      ],
    ));
  }
  for (let i = 0; i < count; i++) {
    runs.push({
      id: `61000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      cableNumber: `DMX-${i + 1}`,
      signal: 'dmx512',
      from: { target: `device:${devices[i].id}`, portId: 'thru' },
      to: { target: `device:${devices[i + 1].id}`, portId: 'in' },
    });
  }

  const bundle = buildCableDiagrams(rig, undefined, { devices, runs });
  assert.equal(bundle.domains.length, 1);
  const dmx = bundle.domains[0];
  assert.equal(dmx.mode, 'dense-fallback');
  assert.match(dmx.denseReason ?? '', /text\/table fallback/i);

  const svg = cableDiagramsSvg(bundle, { paper: 'letter' });
  assert.ok(svg.includes('data-dense-fallback="true"'));
  assert.equal(svg.includes('<script>'), false, 'Hostile XML/script tags must be strictly escaped in SVG');
  assert.ok(svg.includes('&lt;script&gt;&amp;&quot;hostile&quot;'));
  assert.equal(parseSvgEdges(svg).length, count);
  assert.equal(CABLE_DIAGRAMS_SVG_SUFFIX, 'cable-diagrams.svg');

  // Verify Electron desktop/main.cjs registers `.cable-diagrams.svg` BEFORE generic `.svg` so first-match dialog title wins.
  const desktopMain = readFileSync(new URL('../desktop/main.cjs', import.meta.url), 'utf8');
  assert.match(desktopMain, /\['\.cable-diagrams\.svg',\s*'Export cable diagrams'/);
  assert.ok(
    desktopMain.indexOf("'.cable-diagrams.svg'") < desktopMain.indexOf("'.svg'"),
    '.cable-diagrams.svg must precede .svg in exportsBySuffix',
  );
});

test('Wave K review regressions: graph-mode hostile port XML escaping, control-char stripping, and A4/Letter chain & fan-out legibility fallback', () => {
  const rig = structuredClone(RIG_TEMPLATES.club_stage);

  // H1 + L2: Graph-mode (2 nodes, 1 run) with hostile port labels (`Audio L&R`, `</title><script>alert(1)</script><title>`, BEL \u0007).
  const src = makeDevice('70000000-0000-4000-8000-000000000001', 'Rack <A&B>', [
    { id: 'out-1', label: 'Audio L&R </title><script>alert(1)</script><title>\u0007', connector: 'xlr3_m', signal: 'audio_line', direction: 'out' },
  ]);
  const dst = makeDevice('70000000-0000-4000-8000-000000000002', 'Amp "1"', [
    { id: 'in-1', label: 'Ch <1> & "2"', connector: 'xlr3_f', signal: 'audio_line', direction: 'in' },
  ]);
  const hostileBundle = buildCableDiagrams(rig, undefined, {
    devices: [src, dst],
    runs: [{
      id: '71000000-0000-4000-8000-000000000001',
      cableNumber: 'A-1',
      signal: 'audio_line',
      from: { target: `device:${src.id}`, portId: 'out-1' },
      to: { target: `device:${dst.id}`, portId: 'in-1' },
    }],
  }, { paper: 'a4' });
  assert.equal(hostileBundle.domains[0].mode, 'graph', '2-node hostile test must exercise graph mode');
  const hostileSvg = cableDiagramsSvg(hostileBundle, { paper: 'a4' });
  assert.equal(hostileSvg.includes('<script>'), false, 'Port label must never inject raw <script>');
  assert.equal(hostileSvg.includes('\u0007'), false, 'XML 1.0 illegal control chars must be stripped');
  assert.equal(/&(?!amp;|lt;|gt;|quot;|apos;)/.test(hostileSvg), false, 'SVG must contain zero unescaped ampersands');
  assert.ok(hostileSvg.includes('Audio L&amp;R &lt;/title&gt;&lt;script&gt;'));

  // M1 (chain): 8-device DMX daisy chain (8 layers) exceeds single-page readable width -> dense-fallback!
  const chainDevs = Array.from({ length: 8 }, (_, i) =>
    makeDevice(`72000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, `Chain ${i + 1}`, [
      { id: 'in', label: 'In', connector: 'xlr5_m', signal: 'dmx512', direction: 'in' },
      { id: 'thru', label: 'Thru', connector: 'xlr5_f', signal: 'dmx512', direction: 'thru' },
    ]),
  );
  const chainRuns = Array.from({ length: 7 }, (_, i) => ({
    id: `73000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    cableNumber: `D-${i + 1}`,
    signal: 'dmx512',
    from: { target: `device:${chainDevs[i].id}`, portId: 'thru' },
    to: { target: `device:${chainDevs[i + 1].id}`, portId: 'in' },
  }));
  const chainBundle = buildCableDiagrams(rig, undefined, { devices: chainDevs, runs: chainRuns }, { paper: 'a4' });
  assert.equal(chainBundle.domains[0].mode, 'dense-fallback', '8-layer DMX chain must switch to text/table fallback for A4 legibility');

  // M1 (tall fan-out): 1 distro feeding 10 loads (> 165 mm scaled height on A4/Letter) -> dense-fallback!
  const fanSrc = makeDevice('74000000-0000-4000-8000-000000000000', 'Main Distro',
    Array.from({ length: 10 }, (_, i) => ({ id: `out-${i + 1}`, label: `Out ${i + 1}`, connector: 'powercon_true1_out', signal: 'power_ac_1p', direction: 'out' })),
  );
  const fanDsts = Array.from({ length: 10 }, (_, i) =>
    makeDevice(`74000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`, `Load ${i + 1}`, [
      { id: 'in', label: 'In', connector: 'powercon_true1_in', signal: 'power_ac_1p', direction: 'in' },
    ]),
  );
  const fanRuns = fanDsts.map((d, i) => ({
    id: `75000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
    cableNumber: `P-${i + 1}`,
    signal: 'power_ac_1p',
    from: { target: `device:${fanSrc.id}`, portId: `out-${i + 1}` },
    to: { target: `device:${d.id}`, portId: 'in' },
  }));
  for (const paper of ['a4', 'letter']) {
    const fanBundle = buildCableDiagrams(rig, undefined, { devices: [fanSrc, ...fanDsts], runs: fanRuns }, { paper });
    assert.equal(fanBundle.domains[0].mode, 'dense-fallback', `1-to-10 fan-out must switch to fallback on ${paper}`);
  }
});
