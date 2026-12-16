/**
 * G3 Cable Diagrams — deterministic branching & cyclic SVG diagrams for DMX, Power, AV, and Network
 * domains built directly from `buildCableSchedule()` so every diagram endpoint matches CSV rows exactly.
 *
 * Includes an automatic structured text/table fallback for dense topologies that would become unreadable
 * on A4/Letter pages. Kept strictly lazy so zero bytes enter `index.html` or `xr-show.html` static startup.
 */

import type { CableBookDocument, CableSignal } from '../types/cableBookTypes';
import type { RigConfig, VenueType } from '../types/show';
import type { NativeStage } from './showFile';
import { loadTitleBlock, type PlotPaperSize, type PlotTitleBlockState } from './plotPlan';
import {
  buildCableSchedule,
  type CableSchedule,
  type CableScheduleRow,
  type CableScheduleRowStatus,
} from './cableSchedule';
import {
  hasPaperworkCableDiagramsSection,
  hasPaperworkCableSection,
  resolvePaperworkBookSections,
} from './showPaperwork';

export { buildCableSchedule, cableScheduleCsv } from './cableSchedule';

export const CABLE_DIAGRAMS_SENTINEL = 'stageforge.cableDiagrams.v1';
export const CABLE_DIAGRAMS_SVG_SUFFIX = 'cable-diagrams.svg';

/** Thresholds above which a domain switches to structured text/table fallback for A4/Letter legibility. */
export const CABLE_DIAGRAM_DENSE_NODE_LIMIT = 36;
export const CABLE_DIAGRAM_DENSE_EDGE_LIMIT = 48;
export const CABLE_DIAGRAM_DENSE_LAYER_LIMIT = 5;
export const CABLE_DIAGRAM_DENSE_WIDTH_LIMIT = 1500;
export const CABLE_DIAGRAM_MAX_PAGE_HEIGHT_MM = 165;

export type CableDiagramDomainId = 'power' | 'dmx' | 'network' | 'av' | 'other';

export interface CableDiagramNode {
  id: string;
  label: string;
  targetKey: string;
  isDangling: boolean;
  isOpenPlaceholder: boolean;
  ports: string[];
  layer: number;
  slot: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CableDiagramEdge {
  rowNumber: number;
  runId: string;
  cableNumber: string;
  label: string;
  edgeLabel: string;
  signal: CableSignal;
  signalLabel: string;
  fromNodeId: string;
  fromTarget: string;
  fromPort: string;
  toNodeId: string;
  toTarget: string;
  toPort: string;
  stockPullLabel: string;
  redundancy: string;
  status: CableScheduleRowStatus;
  diagnosticCodes: string[];
  /** True when the layout routed this edge as a cycle return / back-edge or self-loop. */
  isCycleEdge: boolean;
  /** True when the edge is part of a verified managed redundancy ring. */
  isValidRing: boolean;
  /** True when either endpoint is dangling or missing its port. */
  isDangling: boolean;
  /** Parallel index among edges sharing the same (fromNodeId, toNodeId) pair. */
  parallelIndex: number;
  parallelCount: number;
  /** Deterministic SVG path `d` attribute (empty string in dense fallback mode). */
  pathD: string;
  labelX: number;
  labelY: number;
}

export interface CableDiagramFallbackGroup {
  fromNodeId: string;
  fromTarget: string;
  edges: CableDiagramEdge[];
}

export interface CableDomainDiagram {
  domain: CableDiagramDomainId;
  title: string;
  mode: 'graph' | 'dense-fallback';
  denseReason: string | null;
  nodeCount: number;
  edgeCount: number;
  layerCount: number;
  cycleEdgeCount: number;
  nodes: CableDiagramNode[];
  edges: CableDiagramEdge[];
  fallbackGroups: CableDiagramFallbackGroup[];
  viewBoxWidth: number;
  viewBoxHeight: number;
  /** Standalone domain SVG markup (graph or dense vector table fallback). */
  svg: string;
}

export interface CableDiagramsBundle {
  rigName: string;
  venue: VenueType;
  hasRuns: boolean;
  schedule: CableSchedule;
  domains: CableDomainDiagram[];
}

export interface CableDiagramRenderOptions {
  paper?: PlotPaperSize;
  titleBlock?: Partial<PlotTitleBlockState>;
  generatedDate?: string;
  sheetLabel?: string;
  monochrome?: boolean;
  denseNodeLimit?: number;
  denseEdgeLimit?: number;
}

const DOMAIN_ORDER: readonly CableDiagramDomainId[] = ['power', 'dmx', 'network', 'av', 'other'];

const DOMAIN_TITLES: Readonly<Record<CableDiagramDomainId, string>> = {
  power: 'Power Distribution',
  dmx: 'DMX512 / RDM Control',
  network: 'Network (sACN / Art-Net / Dante / Control)',
  av: 'AV, Video, Audio & Comms',
  other: 'Other Signals',
};

const NATURAL_COLLATOR = new Intl.Collator('en', { numeric: true, sensitivity: 'base' });

const CYCLE_DIAG_CODES = new Set([
  'VALID_NETWORK_RING',
  'UNMANAGED_NETWORK_LOOP',
  'INVALID_POWER_LOOP',
  'INVALID_DMX_LOOP',
  'SELF_LOOP_SAME_PORT',
]);

export function domainForCableSignal(signal: CableSignal): CableDiagramDomainId {
  switch (signal) {
    case 'power_ac_3p':
    case 'power_ac_1p':
    case 'power_dc':
      return 'power';
    case 'dmx512':
    case 'rdm':
      return 'dmx';
    case 'sacn_artnet':
    case 'ethernet_control':
    case 'audio_aes_dante':
      return 'network';
    case 'video_sdi':
    case 'video_hdmi':
    case 'video_fiber':
    case 'audio_speaker':
    case 'audio_line':
    case 'audio_mic':
    case 'intercom':
    case 'timecode_ltc':
      return 'av';
    default:
      return 'other';
  }
}

const XML_ILLEGAL_CTRL_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\uFFFE\uFFFF]/g;

export function escapeXml(raw: string): string {
  return raw
    .replace(XML_ILLEGAL_CTRL_RE, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function clampLabel(raw: string, maxChars: number): string {
  const chars = [...raw];
  if (chars.length <= maxChars) return raw;
  return `${chars.slice(0, Math.max(1, maxChars - 1)).join('')}…`;
}

function formatEdgeLabel(row: CableScheduleRow): string {
  const head = [row.cableNumber, row.label].filter(Boolean).join(' · ') || `#${row.rowNumber}`;
  const tailParts: string[] = [];
  if (row.stockStatus === 'rounded' && row.rentalPullLengthM !== null) {
    tailParts.push(`${row.rentalPullLengthM}m`);
  } else if (row.geometricLengthM !== null) {
    tailParts.push(`${row.geometricLengthM.toFixed(1)}m`);
  }
  if (row.phase) tailParts.push(row.phase);
  if (row.circuits) tailParts.push(`${row.circuits}c`);
  if (row.redundancy) tailParts.push(row.redundancy);
  return tailParts.length > 0 ? `${head} (${tailParts.join(' · ')})` : head;
}

function strokeForEdge(edge: CableDiagramEdge, monochrome: boolean): { color: string; dash: string; width: number } {
  if (monochrome) {
    if (edge.status === 'ERROR') return { color: '#000000', dash: '6 3', width: 2.2 };
    if (edge.isValidRing) return { color: '#222222', dash: '4 3', width: 1.8 };
    if (edge.status === 'WARN') return { color: '#333333', dash: '2 2', width: 1.8 };
    return { color: '#111111', dash: '', width: 1.5 };
  }
  if (edge.status === 'ERROR') return { color: '#fb7185', dash: '6 3', width: 2.2 };
  if (edge.isValidRing) return { color: '#34d399', dash: '5 3', width: 2.0 };
  if (edge.status === 'WARN') return { color: '#fbbf24', dash: '3 2', width: 1.8 };
  return { color: '#38bdf8', dash: '', width: 1.6 };
}

function renderDomainSvg(
  domain: CableDiagramDomainId,
  title: string,
  mode: 'graph' | 'dense-fallback',
  denseReason: string | null,
  nodes: readonly CableDiagramNode[],
  edges: readonly CableDiagramEdge[],
  viewBoxWidth: number,
  viewBoxHeight: number,
  monochrome: boolean,
): string {
  const bg = monochrome ? '#ffffff' : '#09090b';
  const fg = monochrome ? '#000000' : '#f4f4f5';
  const muted = monochrome ? '#444444' : '#a1a1aa';
  const cardFill = monochrome ? '#f8f8f8' : '#18181b';
  const cardStroke = monochrome ? '#111111' : '#3f3f46';
  const dangerStroke = monochrome ? '#000000' : '#fb7185';
  const pillFill = monochrome ? '#ffffff' : '#09090b';
  const pillStroke = monochrome ? '#555555' : '#27272a';
  const arrowId = `arrow-${domain}-${monochrome ? 'mono' : 'dark'}`;
  const arrowErrId = `arrow-err-${domain}-${monochrome ? 'mono' : 'dark'}`;
  const arrowRingId = `arrow-ring-${domain}-${monochrome ? 'mono' : 'dark'}`;

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${viewBoxWidth} ${viewBoxHeight}" width="${viewBoxWidth}" height="${viewBoxHeight}" role="img" aria-label="${escapeXml(title)} cable diagram" data-cable-diagram-domain="${domain}" data-cable-diagram-mode="${mode}"${mode === 'dense-fallback' ? ' data-dense-fallback="true"' : ''}>`,
  );
  parts.push(
    `<defs>` +
      `<marker id="${arrowId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${monochrome ? '#111111' : '#38bdf8'}"/></marker>` +
      `<marker id="${arrowErrId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${monochrome ? '#000000' : '#fb7185'}"/></marker>` +
      `<marker id="${arrowRingId}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M 0 1 L 10 5 L 0 9 z" fill="${monochrome ? '#222222' : '#34d399'}"/></marker>` +
      `</defs>`,
  );
  parts.push(`<rect x="0" y="0" width="${viewBoxWidth}" height="${viewBoxHeight}" fill="${bg}" />`);
  parts.push(
    `<text x="20" y="26" fill="${fg}" font-family="Inter, system-ui, sans-serif" font-size="14" font-weight="700">${escapeXml(title)}</text>`,
  );
  parts.push(
    `<text x="20" y="42" fill="${muted}" font-family="ui-monospace, Consolas, monospace" font-size="10">${nodes.length} nodes · ${edges.length} runs${mode === 'dense-fallback' && denseReason ? ` · ${escapeXml(denseReason)}` : ''}</text>`,
  );

  if (mode === 'dense-fallback') {
    // Crisp vector text/table fallback preserving exact CSV endpoints cleanly inside the SVG.
    const rowH = 20;
    const headerY = 66;
    parts.push(
      `<line x1="18" y1="${headerY + 6}" x2="${viewBoxWidth - 18}" y2="${headerY + 6}" stroke="${cardStroke}" stroke-width="1"/>`,
    );
    parts.push(
      `<g font-family="ui-monospace, Consolas, monospace" font-size="9.5" font-weight="700" fill="${muted}">` +
        `<text x="20" y="${headerY}">#</text>` +
        `<text x="52" y="${headerY}">Cable / Label</text>` +
        `<text x="210" y="${headerY}">From Target · Port</text>` +
        `<text x="485" y="${headerY}">To Target · Port</text>` +
        `<text x="760" y="${headerY}">Pull</text>` +
        `<text x="840" y="${headerY}">Status</text>` +
        `</g>`,
    );
    edges.forEach((edge, idx) => {
      const y = headerY + 24 + idx * rowH;
      const fromText = edge.fromPort ? `${edge.fromTarget} · ${edge.fromPort}` : edge.fromTarget;
      const toText = edge.toPort ? `${edge.toTarget} · ${edge.toPort}` : edge.toTarget;
      parts.push(
        `<g data-cable-edge="${escapeXml(edge.runId)}" data-from-target="${escapeXml(edge.fromTarget)}" data-from-port="${escapeXml(edge.fromPort)}" data-to-target="${escapeXml(edge.toTarget)}" data-to-port="${escapeXml(edge.toPort)}" font-family="ui-monospace, Consolas, monospace" font-size="9.5" fill="${fg}">` +
          `<text x="20" y="${y}">${edge.rowNumber}</text>` +
          `<text x="52" y="${y}">${escapeXml(clampLabel(edge.cableNumber || edge.label || `#${edge.rowNumber}`, 22))}</text>` +
          `<text x="210" y="${y}">${escapeXml(clampLabel(fromText, 38))}</text>` +
          `<text x="485" y="${y}">${escapeXml(clampLabel(toText, 38))}</text>` +
          `<text x="760" y="${y}">${escapeXml(clampLabel(edge.stockPullLabel, 12))}</text>` +
          `<text x="840" y="${y}">${escapeXml(edge.isCycleEdge ? `${edge.status} (CYCLE)` : edge.status)}</text>` +
          `</g>`,
      );
    });
    parts.push(`</svg>`);
    return parts.join('\n');
  }

  // Graph mode: render edges first, then nodes on top so boxes stay crisp.
  for (const edge of edges) {
    const st = strokeForEdge(edge, monochrome);
    const marker =
      edge.status === 'ERROR'
        ? `url(#${arrowErrId})`
        : edge.isValidRing
          ? `url(#${arrowRingId})`
          : `url(#${arrowId})`;
    const shortEdge = clampLabel(edge.edgeLabel, 32);
    const pillW = Math.max(64, Math.min(210, shortEdge.length * 6.1 + 14));
    const pillH = 16;
    const titleTip = `${edge.edgeLabel}: ${edge.fromTarget}${edge.fromPort ? ` (${edge.fromPort})` : ''} → ${edge.toTarget}${edge.toPort ? ` (${edge.toPort})` : ''}`;

    parts.push(
      `<g data-cable-edge="${escapeXml(edge.runId)}" data-from-target="${escapeXml(edge.fromTarget)}" data-from-port="${escapeXml(edge.fromPort)}" data-to-target="${escapeXml(edge.toTarget)}" data-to-port="${escapeXml(edge.toPort)}"${edge.isCycleEdge ? ' data-cycle-edge="true"' : ''}>` +
        `<title>${escapeXml(titleTip)}</title>` +
        `<path d="${edge.pathD}" fill="none" stroke="${st.color}" stroke-width="${st.width}"${st.dash ? ` stroke-dasharray="${st.dash}"` : ''} marker-end="${marker}" />` +
        `<rect x="${(edge.labelX - pillW / 2).toFixed(1)}" y="${(edge.labelY - pillH / 2).toFixed(1)}" width="${pillW.toFixed(1)}" height="${pillH}" rx="4" fill="${pillFill}" stroke="${pillStroke}" stroke-width="0.9" />` +
        `<text x="${edge.labelX.toFixed(1)}" y="${(edge.labelY + 3.5).toFixed(1)}" text-anchor="middle" fill="${st.color}" font-family="ui-monospace, Consolas, monospace" font-size="9">${escapeXml(shortEdge)}</text>` +
        `</g>`,
    );
  }

  for (const node of nodes) {
    const stroke = node.isDangling ? dangerStroke : cardStroke;
    const dash = node.isDangling || node.isOpenPlaceholder ? ' stroke-dasharray="4 3"' : '';
    const displayTitle = clampLabel(node.label, 24);
    const shownPorts = node.ports.slice(0, 4);
    const extraPorts = node.ports.length - shownPorts.length;
    parts.push(
      `<g data-cable-node="${escapeXml(node.id)}" data-node-label="${escapeXml(node.label)}">` +
        `<title>${escapeXml(node.label)}${node.ports.length ? ` · Ports: ${escapeXml(node.ports.join(', '))}` : ''}</title>` +
        `<rect x="${node.x}" y="${node.y}" width="${node.width}" height="${node.height}" rx="6" fill="${cardFill}" stroke="${stroke}" stroke-width="${node.isDangling ? 1.8 : 1.2}"${dash} />` +
        `<text x="${node.x + 10}" y="${node.y + 18}" fill="${fg}" font-family="Inter, system-ui, sans-serif" font-size="11" font-weight="700">${escapeXml(displayTitle)}</text>` +
        shownPorts
          .map(
            (port, pIdx) =>
              `<text x="${node.x + 10}" y="${node.y + 34 + pIdx * 13}" fill="${muted}" font-family="ui-monospace, Consolas, monospace" font-size="9">• ${escapeXml(clampLabel(port, 25))}</text>`,
          )
          .join('') +
        (extraPorts > 0
          ? `<text x="${node.x + 10}" y="${node.y + 34 + shownPorts.length * 13}" fill="${muted}" font-family="ui-monospace, Consolas, monospace" font-size="8.5">+${extraPorts} more port${extraPorts === 1 ? '' : 's'}</text>`
          : '') +
        `</g>`,
    );
  }

  parts.push(`</svg>`);
  return parts.join('\n');
}

function buildDomainDiagram(
  domain: CableDiagramDomainId,
  domainRows: readonly CableScheduleRow[],
  options: CableDiagramRenderOptions,
): CableDomainDiagram {
  const title = DOMAIN_TITLES[domain];
  const monochrome = options.monochrome === true;
  const denseNodeLimit = options.denseNodeLimit ?? CABLE_DIAGRAM_DENSE_NODE_LIMIT;
  const denseEdgeLimit = options.denseEdgeLimit ?? CABLE_DIAGRAM_DENSE_EDGE_LIMIT;

  // 1) Collect unique nodes with deterministic metadata directly from canonical schedule rows.
  const nodeMap = new Map<
    string,
    {
      id: string;
      label: string;
      targetKey: string;
      isDangling: boolean;
      isOpenPlaceholder: boolean;
      ports: Set<string>;
      inDeg: number;
      outDeg: number;
    }
  >();

  const ensureNode = (
    id: string,
    label: string,
    targetKey: string,
    port: string,
    isOpen: boolean,
  ) => {
    let entry = nodeMap.get(id);
    if (!entry) {
      entry = {
        id,
        label,
        targetKey,
        isDangling: label.startsWith('[Dangling]'),
        isOpenPlaceholder: isOpen,
        ports: new Set<string>(),
        inDeg: 0,
        outDeg: 0,
      };
      nodeMap.set(id, entry);
    }
    if (port) entry.ports.add(port);
    return entry;
  };

  interface RawEdge {
    row: CableScheduleRow;
    fromId: string;
    toId: string;
    isBackEdge: boolean;
  }

  const rawEdges: RawEdge[] = [];
  for (const row of domainRows) {
    const fromIsOpen = row.fromTargetKey.length === 0;
    const toIsOpen = row.toTargetKey.length === 0;
    const fromId = fromIsOpen ? `open-from:${row.runId}` : row.fromTargetKey;
    const toId = toIsOpen ? `open-to:${row.runId}` : row.toTargetKey;
    const fromNode = ensureNode(fromId, row.fromTarget, row.fromTargetKey, row.fromPort, fromIsOpen);
    const toNode = ensureNode(toId, row.toTarget, row.toTargetKey, row.toPort, toIsOpen);
    fromNode.outDeg += 1;
    toNode.inDeg += 1;
    rawEdges.push({ row, fromId, toId, isBackEdge: false });
  }

  // Canonical node ordering: true sources (inDeg === 0) first, then devices before fixtures, then natural label, then ID.
  const canonicalNodeIds = [...nodeMap.values()]
    .sort((a, b) => {
      const aSrc = a.inDeg === 0 ? 0 : 1;
      const bSrc = b.inDeg === 0 ? 0 : 1;
      if (aSrc !== bSrc) return aSrc - bSrc;
      const aDev = a.targetKey.startsWith('device:') ? 0 : 1;
      const bDev = b.targetKey.startsWith('device:') ? 0 : 1;
      if (aDev !== bDev) return aDev - bDev;
      const lbl = NATURAL_COLLATOR.compare(a.label, b.label);
      if (lbl !== 0) return lbl;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    })
    .map((n) => n.id);

  // 2) Deterministic cycle-breaking DFS so cyclic power/DMX/network graphs lay out without infinite loops.
  const outEdgesByNode = new Map<string, RawEdge[]>();
  for (const e of rawEdges) {
    const list = outEdgesByNode.get(e.fromId) ?? [];
    list.push(e);
    outEdgesByNode.set(e.fromId, list);
  }
  const color = new Map<string, 0 | 1 | 2>(); // 0=unvisited, 1=visiting, 2=done
  for (const startId of canonicalNodeIds) {
    if ((color.get(startId) ?? 0) !== 0) continue;
    interface DfsFrame {
      nodeId: string;
      edgeIdx: number;
    }
    const stack: DfsFrame[] = [{ nodeId: startId, edgeIdx: 0 }];
    color.set(startId, 1);
    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const edgesOut = outEdgesByNode.get(top.nodeId) ?? [];
      if (top.edgeIdx >= edgesOut.length) {
        color.set(top.nodeId, 2);
        stack.pop();
        continue;
      }
      const edge = edgesOut[top.edgeIdx++];
      if (edge.fromId === edge.toId) {
        edge.isBackEdge = true;
        continue;
      }
      const targetColor = color.get(edge.toId) ?? 0;
      if (targetColor === 1) {
        edge.isBackEdge = true;
      } else if (targetColor === 0) {
        color.set(edge.toId, 1);
        stack.push({ nodeId: edge.toId, edgeIdx: 0 });
      }
    }
  }

  // 3) Longest-path topological layering on the acyclic forward edges.
  const dagInDeg = new Map<string, number>();
  const dagOut = new Map<string, string[]>();
  const dagParents = new Map<string, string[]>();
  for (const id of canonicalNodeIds) {
    dagInDeg.set(id, 0);
    dagOut.set(id, []);
    dagParents.set(id, []);
  }
  for (const e of rawEdges) {
    if (e.isBackEdge) continue;
    dagOut.get(e.fromId)!.push(e.toId);
    dagParents.get(e.toId)!.push(e.fromId);
    dagInDeg.set(e.toId, (dagInDeg.get(e.toId) ?? 0) + 1);
  }

  const layerByNode = new Map<string, number>();
  const queue: string[] = [];
  for (const id of canonicalNodeIds) {
    if ((dagInDeg.get(id) ?? 0) === 0) {
      layerByNode.set(id, 0);
      queue.push(id);
    }
  }
  let qHead = 0;
  while (qHead < queue.length) {
    const u = queue[qHead++];
    const uLayer = layerByNode.get(u) ?? 0;
    for (const v of dagOut.get(u) ?? []) {
      const nextLayer = Math.max(layerByNode.get(v) ?? 0, uLayer + 1);
      layerByNode.set(v, nextLayer);
      const rem = (dagInDeg.get(v) ?? 1) - 1;
      dagInDeg.set(v, rem);
      if (rem === 0) queue.push(v);
    }
  }
  for (const id of canonicalNodeIds) {
    if (!layerByNode.has(id)) layerByNode.set(id, 0);
  }

  // Group nodes by layer and sort each layer deterministically by predecessor barycenter.
  const maxLayer = Math.max(0, ...layerByNode.values());
  const layerCount = canonicalNodeIds.length > 0 ? maxLayer + 1 : 0;
  const layers: string[][] = Array.from({ length: layerCount }, () => []);
  for (const id of canonicalNodeIds) {
    layers[layerByNode.get(id) ?? 0].push(id);
  }
  const slotByNode = new Map<string, number>();
  for (let l = 0; l < layers.length; l++) {
    if (l > 0) {
      layers[l].sort((a, b) => {
        const avgSlot = (nodeId: string) => {
          const parents = dagParents.get(nodeId) ?? [];
          if (parents.length === 0) return Number.MAX_SAFE_INTEGER;
          let sum = 0;
          for (const p of parents) sum += slotByNode.get(p) ?? 0;
          return sum / parents.length;
        };
        const diff = avgSlot(a) - avgSlot(b);
        if (Math.abs(diff) > 1e-6) return diff;
        const na = nodeMap.get(a)!;
        const nb = nodeMap.get(b)!;
        const lbl = NATURAL_COLLATOR.compare(na.label, nb.label);
        if (lbl !== 0) return lbl;
        return a < b ? -1 : a > b ? 1 : 0;
      });
    }
    layers[l].forEach((id, idx) => slotByNode.set(id, idx));
  }

  // 4) Compute deterministic node boxes first so A4/Letter physical page legibility can be measured accurately.
  const NODE_W = 196;
  const COL_PITCH = 288;
  const START_X = 24;
  const START_Y = 62;
  const ROW_GAP = 22;

  const nodes: CableDiagramNode[] = [];
  const positionedById = new Map<string, CableDiagramNode>();
  let maxRight = START_X + NODE_W + 24;
  let maxBottom = START_Y + 80;

  for (let l = 0; l < layers.length; l++) {
    let curY = START_Y;
    for (let s = 0; s < layers[l].length; s++) {
      const id = layers[l][s];
      const info = nodeMap.get(id)!;
      const sortedPorts = [...info.ports].sort((a, b) => NATURAL_COLLATOR.compare(a, b));
      const shownPortRows = Math.min(4, sortedPorts.length) + (sortedPorts.length > 4 ? 1 : 0);
      const height = Math.max(44, 30 + shownPortRows * 13 + 8);
      const x = START_X + l * COL_PITCH;
      const y = curY;
      curY += height + ROW_GAP;
      const node: CableDiagramNode = {
        id,
        label: info.label,
        targetKey: info.targetKey,
        isDangling: info.isDangling,
        isOpenPlaceholder: info.isOpenPlaceholder,
        ports: sortedPorts,
        layer: l,
        slot: s,
        x,
        y,
        width: NODE_W,
        height,
      };
      nodes.push(node);
      positionedById.set(id, node);
      if (x + NODE_W + 24 > maxRight) maxRight = x + NODE_W + 24;
      if (y + height + 36 > maxBottom) maxBottom = y + height + 36;
    }
  }

  // Estimate back-edge lanes to determine total graph dimensions before checking page legibility.
  const backEdgeCount = rawEdges.filter((e) => {
    const u = positionedById.get(e.fromId)!;
    const v = positionedById.get(e.toId)!;
    return e.fromId !== e.toId && (e.isBackEdge || v.x <= u.x);
  }).length;
  const candidateGraphW = Math.max(640, Math.ceil(maxRight));
  const candidateGraphH = Math.max(180, Math.ceil(maxBottom + backEdgeCount * 28 + 20));
  const printableWidthMm = options.paper === 'letter' ? 259 : 277;
  // When scaled to fit printable page width, keep diagram height <= 165 mm (one landscape sheet without sliced boxes)
  // and width <= 1500 px so 9 px cable/port labels stay >= ~5.0 pt on Letter and A4.
  const scaledHeightMm = (candidateGraphH * printableWidthMm) / Math.max(candidateGraphW, 960);
  const exceedsPageLegibility =
    candidateGraphW > CABLE_DIAGRAM_DENSE_WIDTH_LIMIT ||
    scaledHeightMm > CABLE_DIAGRAM_MAX_PAGE_HEIGHT_MM;

  const isDense =
    canonicalNodeIds.length > denseNodeLimit ||
    rawEdges.length > denseEdgeLimit ||
    layerCount > CABLE_DIAGRAM_DENSE_LAYER_LIMIT ||
    exceedsPageLegibility;
  const denseReason = isDense
    ? `Dense or oversize topology (${canonicalNodeIds.length} nodes, ${rawEdges.length} runs, ${layerCount} layers, ${Math.round(scaledHeightMm)} mm scaled height) exceeds readable ${(options.paper ?? 'a4').toUpperCase()} single-page threshold — using structured text/table fallback.`
    : null;

  // Count parallel edges per ordered (fromId, toId) pair so multi-runs fan cleanly without overlapping.
  const pairTotals = new Map<string, number>();
  for (const e of rawEdges) {
    const key = `${e.fromId}=>${e.toId}`;
    pairTotals.set(key, (pairTotals.get(key) ?? 0) + 1);
  }
  const pairCursor = new Map<string, number>();

  let backEdgeArcIndex = 0;
  const edges: CableDiagramEdge[] = [];
  for (const raw of rawEdges) {
    const { row, fromId, toId, isBackEdge } = raw;
    const pairKey = `${fromId}=>${toId}`;
    const parallelIndex = pairCursor.get(pairKey) ?? 0;
    pairCursor.set(pairKey, parallelIndex + 1);
    const parallelCount = pairTotals.get(pairKey) ?? 1;

    const u = positionedById.get(fromId)!;
    const v = positionedById.get(toId)!;
    const isValidRing = row.diagnosticCodes.includes('VALID_NETWORK_RING');
    const isCycleEdge = isBackEdge || row.diagnosticCodes.some((c) => CYCLE_DIAG_CODES.has(c));
    const isDangling =
      row.fromTarget.startsWith('[Dangling]') ||
      row.toTarget.startsWith('[Dangling]') ||
      row.fromPort.startsWith('[Missing port]') ||
      row.toPort.startsWith('[Missing port]');

    let pathD = '';
    let labelX = 0;
    let labelY = 0;
    if (!isDense) {
      const spreadOffset = (parallelIndex - (parallelCount - 1) / 2) * 16;
      if (fromId === toId) {
        // Self-loop above/right of the node.
        const sx = u.x + u.width;
        const sy = u.y + 16;
        const ex = u.x + u.width;
        const ey = u.y + u.height - 14;
        const bulge = 46 + parallelIndex * 18;
        pathD = `M ${sx} ${sy} C ${sx + bulge} ${sy - 20}, ${ex + bulge} ${ey + 20}, ${ex} ${ey}`;
        labelX = sx + bulge * 0.85;
        labelY = (sy + ey) / 2;
        if (sx + bulge + 90 > maxRight) maxRight = sx + bulge + 90;
      } else if (isBackEdge || v.x <= u.x) {
        // Cyclic return arc routed cleanly below the graph layers.
        const arcLane = maxBottom + 16 + backEdgeArcIndex * 28;
        backEdgeArcIndex += 1;
        const sx = u.x + u.width / 2;
        const sy = u.y + u.height;
        const ex = v.x + v.width / 2;
        const ey = v.y + v.height;
        pathD = `M ${sx} ${sy} C ${sx} ${arcLane}, ${ex} ${arcLane}, ${ex} ${ey}`;
        labelX = (sx + ex) / 2;
        labelY = arcLane - 6;
      } else {
        // Forward cubic Bezier from right of source to left of destination.
        const sx = u.x + u.width;
        const sy = u.y + u.height / 2 + spreadOffset;
        const ex = v.x;
        const ey = v.y + v.height / 2 + spreadOffset;
        const dx = Math.max(40, (ex - sx) * 0.45);
        pathD = `M ${sx} ${sy} C ${sx + dx} ${sy}, ${ex - dx} ${ey}, ${ex} ${ey}`;
        labelX = (sx + ex) / 2;
        labelY = (sy + ey) / 2 + (parallelCount > 1 ? spreadOffset * 0.6 : 0);
      }
    }

    edges.push({
      rowNumber: row.rowNumber,
      runId: row.runId,
      cableNumber: row.cableNumber,
      label: row.label,
      edgeLabel: formatEdgeLabel(row),
      signal: row.signal,
      signalLabel: row.signalLabel,
      fromNodeId: fromId,
      fromTarget: row.fromTarget,
      fromPort: row.fromPort,
      toNodeId: toId,
      toTarget: row.toTarget,
      toPort: row.toPort,
      stockPullLabel: row.stockPullLabel,
      redundancy: row.redundancy,
      status: row.status,
      diagnosticCodes: row.diagnosticCodes,
      isCycleEdge,
      isValidRing,
      isDangling,
      parallelIndex,
      parallelCount,
      pathD,
      labelX,
      labelY,
    });
  }

  // Group edges by source node for the structured text/table fallback view.
  const fallbackMap = new Map<string, CableDiagramFallbackGroup>();
  for (const edge of edges) {
    let grp = fallbackMap.get(edge.fromNodeId);
    if (!grp) {
      grp = { fromNodeId: edge.fromNodeId, fromTarget: edge.fromTarget, edges: [] };
      fallbackMap.set(edge.fromNodeId, grp);
    }
    grp.edges.push(edge);
  }
  const fallbackGroups = [...fallbackMap.values()];

  const mode: 'graph' | 'dense-fallback' = isDense ? 'dense-fallback' : 'graph';
  const viewBoxWidth = isDense ? 920 : Math.max(640, Math.ceil(maxRight));
  const viewBoxHeight = isDense
    ? Math.max(120, 96 + edges.length * 20)
    : Math.max(180, Math.ceil(maxBottom + backEdgeArcIndex * 28 + 20));

  const svg = renderDomainSvg(
    domain,
    title,
    mode,
    denseReason,
    nodes,
    edges,
    viewBoxWidth,
    viewBoxHeight,
    monochrome,
  );

  return {
    domain,
    title,
    mode,
    denseReason,
    nodeCount: nodes.length,
    edgeCount: edges.length,
    layerCount,
    cycleEdgeCount: edges.filter((e) => e.isCycleEdge).length,
    nodes,
    edges,
    fallbackGroups,
    viewBoxWidth,
    viewBoxHeight,
    svg,
  };
}

/**
 * Build deterministic per-domain cable diagrams (Power, DMX, Network, AV, plus Other if present)
 * directly from `buildCableSchedule()` so every diagram endpoint matches the CSV byte-for-byte.
 */
export function buildCableDiagrams(
  rig: RigConfig,
  stage?: NativeStage,
  book?: CableBookDocument,
  options: CableDiagramRenderOptions = {},
  preSchedule?: CableSchedule,
): CableDiagramsBundle {
  const schedule = preSchedule ?? buildCableSchedule(rig, stage, book);
  const rowsByDomain = new Map<CableDiagramDomainId, CableScheduleRow[]>();
  for (const row of schedule.rows) {
    const dom = domainForCableSignal(row.signal);
    const list = rowsByDomain.get(dom) ?? [];
    list.push(row);
    rowsByDomain.set(dom, list);
  }

  const domains: CableDomainDiagram[] = [];
  for (const dom of DOMAIN_ORDER) {
    const rows = rowsByDomain.get(dom);
    if (!rows || rows.length === 0) continue;
    domains.push(buildDomainDiagram(dom, rows, options));
  }

  return {
    rigName: schedule.rigName,
    venue: schedule.venue,
    hasRuns: schedule.rows.length > 0,
    schedule,
    domains,
  };
}

/**
 * Export a single self-contained, printable SVG document combining all present domain diagrams
 * (or a clean empty-state sheet when no cable runs exist). Identical bytes across Paperwork and Show Files.
 */
export function cableDiagramsSvg(
  bundle: CableDiagramsBundle,
  options: CableDiagramRenderOptions = {},
): string {
  const paper = (options.paper ?? 'a4').toUpperCase();
  const venue = options.titleBlock?.venue || bundle.venue.toUpperCase();
  const designer = options.titleBlock?.designer ? ` · Designer: ${options.titleBlock.designer}` : '';
  const revision = options.titleBlock?.revision ? ` · Rev: ${options.titleBlock.revision}` : '';
  const dateStr = options.titleBlock?.date || options.generatedDate || '';
  const sheetStr = options.sheetLabel ? ` · ${options.sheetLabel}` : '';
  const monochrome = options.monochrome !== false;
  const bg = monochrome ? '#ffffff' : '#09090b';
  const fg = monochrome ? '#000000' : '#f4f4f5';
  const muted = monochrome ? '#444444' : '#a1a1aa';
  const rule = monochrome ? '#111111' : '#3f3f46';

  const headerHeight = 64;
  const pad = 20;
  const domainGap = 20;
  const maxWidth = Math.max(
    960,
    ...bundle.domains.map((d) => d.viewBoxWidth + pad * 2),
  );

  let cursorY = headerHeight + pad;
  const embedded: string[] = [];
  if (bundle.domains.length === 0) {
    embedded.push(
      `<text x="${pad}" y="${cursorY + 24}" fill="${muted}" font-family="Inter, system-ui, sans-serif" font-size="13">No cable runs authored in this show.</text>`,
    );
    cursorY += 64;
  } else {
    for (const d of bundle.domains) {
      // Re-render each domain in the requested palette so standalone SVG exports default to crisp print black-on-white.
      const domainSvg = renderDomainSvg(
        d.domain,
        d.title,
        d.mode,
        d.denseReason,
        d.nodes,
        d.edges,
        d.viewBoxWidth,
        d.viewBoxHeight,
        monochrome,
      );
      const inner = domainSvg.replace(/^<svg[^>]*>/, `<svg x="${pad}" y="${cursorY}" width="${d.viewBoxWidth}" height="${d.viewBoxHeight}" viewBox="0 0 ${d.viewBoxWidth} ${d.viewBoxHeight}" data-cable-diagram-domain="${d.domain}" data-cable-diagram-mode="${d.mode}"${d.mode === 'dense-fallback' ? ' data-dense-fallback="true"' : ''}>`);
      embedded.push(inner);
      cursorY += d.viewBoxHeight + domainGap;
    }
  }

  const totalHeight = cursorY + pad;
  const metaLine = `Venue: ${venue}${designer}${revision} · ${bundle.schedule.runCount} runs · ${bundle.domains.length} domain(s) · Paper: ${paper}${dateStr ? ` · Date: ${dateStr}` : ''}${sheetStr}`;

  return [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${maxWidth} ${totalHeight}" width="${maxWidth}" height="${totalHeight}" data-cable-diagrams-sentinel="${CABLE_DIAGRAMS_SENTINEL}" data-paper="${(options.paper ?? 'a4')}">`,
    `<rect x="0" y="0" width="${maxWidth}" height="${totalHeight}" fill="${bg}" />`,
    `<text x="${pad}" y="28" fill="${fg}" font-family="Inter, system-ui, sans-serif" font-size="18" font-weight="700">${escapeXml(bundle.rigName)} — Cable Diagrams</text>`,
    `<text x="${pad}" y="46" fill="${muted}" font-family="ui-monospace, Consolas, monospace" font-size="10.5">${escapeXml(metaLine)}</text>`,
    `<line x1="${pad}" y1="${headerHeight - 6}" x2="${maxWidth - pad}" y2="${headerHeight - 6}" stroke="${rule}" stroke-width="1.2" />`,
    ...embedded,
    `</svg>`,
  ].join('\n');
}

function formatLocalDateNow(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

/**
 * Shared single-source exporter for Paperwork and Show Files so both entry points
 * use identical title block, paper size, logical sheet label, date, and monochrome SVG bytes.
 */
export function exportCableDiagramsSvg(
  rig: RigConfig,
  stage: NativeStage | undefined,
  book: CableBookDocument | undefined,
  options: {
    titleBlock?: PlotTitleBlockState;
    hasCommissioning?: boolean;
    generatedDate?: string;
    preBundle?: CableDiagramsBundle;
  } = {},
): string {
  const titleBlock = options.titleBlock ?? loadTitleBlock();
  const generatedDate = options.generatedDate ?? formatLocalDateNow();
  const sections = resolvePaperworkBookSections({
    hasCables: hasPaperworkCableSection(book),
    hasCableDiagrams: hasPaperworkCableDiagramsSection(book),
    hasCommissioning: Boolean(options.hasCommissioning),
  });
  const sheetLabel = sections.find((s) => s.id === 'cableDiagrams')?.sheetLabel;
  const bundle =
    options.preBundle ??
    buildCableDiagrams(rig, stage, book, { paper: titleBlock.paper, monochrome: true });
  return cableDiagramsSvg(bundle, {
    paper: titleBlock.paper,
    titleBlock,
    generatedDate,
    sheetLabel,
    monochrome: true,
  });
}
