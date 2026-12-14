import * as THREE from 'three';
import { getPlatforms, stageSurfaceHeight } from '../data/stageDesign';
import { DJ_BOOTH_DEPTH, DJ_BOOTH_HEIGHT, DJ_BOOTH_STRIP_DEPTH, DJ_BOOTH_STRIP_Z, DJ_BOOTH_WIDTH, DJ_BOOTH_Z,
  subwooferPositions } from '../data/stageEquipment';
import { SPEAKER_PROFILES } from '../data/speakerProfiles';
import { AUDIENCE_FRONT_RAILS, computeVenueBounds, VENUE_WALL_THICKNESS } from '../data/venueBounds';
import type { RigConfig } from '../types/show';
import { withExportRole, type ExportRole } from './exportRole';
import type { SharedMaterials } from './geometryBuilders';
import { createPleatedVelvetMaterial } from './scenicFabrics';
import { applyAtomicShaderPatch, registerShaderHook, unregisterShaderHook, type ShaderHookDescriptor } from './shaderHookRegistry';

const EPSILON = 1e-6;
const GOING = 0.28;
const FRAME_HEIGHT = 0.095;
const GUARD_HEIGHT = 1.08;

interface Edge {
  alongX: boolean;
  side: 1 | -1;
  fixed: number;
  start: number;
  end: number;
  top: number;
  bottom: number;
  upper: number;
  lower: number;
}

interface Flight {
  edge: Edge;
  center: number;
  width: number;
  risers: number;
  run: number;
}

function stepCount(edge: Edge) {
  return Math.max(2, Math.round((edge.top - edge.bottom) / 0.18));
}

function approachEnd(edge: Edge, run: number) {
  return edge.fixed + edge.side * (run + 0.22);
}

function axis(extents: number[]) {
  const values: number[] = [];
  const index = new Map<number, number>();
  for (const value of extents.sort((a, b) => a - b)) {
    if (!values.length || value - values[values.length - 1] > EPSILON) values.push(value);
    index.set(value, values.length - 1);
  }
  return { values, index };
}

/** A raster of exact rectangle boundaries, with connected walkable levels and merged exposed runs. */
export function layoutDeckAccess(rig: RigConfig, authoredRig = rig) {
  const platforms = getPlatforms(rig).map(p => ({
    height: p.height, left: p.x - p.width / 2, right: p.x + p.width / 2,
    back: p.z - p.depth / 2, front: p.z + p.depth / 2,
  }));
  const { values: xs, index: xi } = axis(platforms.flatMap(p => [p.left, p.right]));
  const { values: zs, index: zi } = axis(platforms.flatMap(p => [p.back, p.front]));
  const width = Math.max(0, xs.length - 1), depth = Math.max(0, zs.length - 1);
  const heights = new Float64Array(width * depth);
  const regions = new Int32Array(heights.length);
  for (const p of platforms) {
    const endX = xi.get(p.right)!, endZ = zi.get(p.front)!;
    for (let z = zi.get(p.back)!; z < endZ; z++) {
      const row = z * width;
      for (let x = xi.get(p.left)!; x < endX; x++) heights[row + x] = Math.max(heights[row + x], p.height);
    }
  }

  const queue = new Int32Array(heights.length);
  let region = 0;
  for (let i = 0; i < heights.length; i++) {
    if (heights[i] <= 0 || regions[i]) continue;
    const height = heights[i];
    regions[i] = ++region;
    queue[0] = i;
    let size = 1;
    const visit = (j: number) => {
      if (heights[j] !== height || regions[j]) return;
      regions[j] = region;
      queue[size++] = j;
    };
    for (let k = 0; k < size; k++) {
      const cell = queue[k], x = cell % width;
      if (x > 0) visit(cell - 1);
      if (x + 1 < width) visit(cell + 1);
      if (cell >= width) visit(cell - width);
      if (cell + width < heights.length) visit(cell + width);
    }
  }

  const edges: Edge[] = [];
  for (const alongX of [true, false]) {
    const along = alongX ? xs : zs, across = alongX ? zs : xs;
    const stride = alongX ? width : 1, step = alongX ? 1 : width;
    for (let boundary = 0; boundary < across.length; boundary++) {
      let run: Edge | undefined;
      for (let i = 0; i + 1 < along.length; i++) {
        const before = boundary > 0 ? (boundary - 1) * stride + i * step : -1;
        const after = boundary + 1 < across.length ? boundary * stride + i * step : -1;
        const a = heights[before] ?? 0, b = heights[after] ?? 0;
        if (Math.abs(a - b) <= EPSILON) {
          run = undefined;
          continue;
        }
        const side = a > b ? 1 : -1;
        const top = Math.max(a, b), bottom = Math.min(a, b);
        const upper = regions[side === 1 ? before : after] ?? 0;
        const lower = regions[side === 1 ? after : before] ?? 0;
        if (run && run.side === side && run.upper === upper && run.lower === lower) {
          run.end = along[i + 1];
        } else {
          run = { alongX, side, fixed: across[boundary], start: along[i], end: along[i + 1], top, bottom, upper, lower };
          edges.push(run);
        }
      }
    }
  }

  const flights: Flight[] = [];
  const occupied: Array<{ left: number; right: number; back: number; front: number }> = [];
  const floorObstacles: typeof occupied = [];
  const booth = rig.audioRig?.djBooth ? {
    left: -DJ_BOOTH_WIDTH / 2, right: DJ_BOOTH_WIDTH / 2,
    back: DJ_BOOTH_Z - DJ_BOOTH_DEPTH / 2,
    front: DJ_BOOTH_Z + DJ_BOOTH_STRIP_Z + DJ_BOOTH_STRIP_DEPTH / 2,
    y: stageSurfaceHeight(authoredRig, 0, DJ_BOOTH_Z),
  } : undefined;
  const boothAtFlight = (edge: Edge) => booth && booth.y < edge.top + EPSILON &&
    booth.y + DJ_BOOTH_HEIGHT > edge.bottom + EPSILON;
  let apronStart: number | undefined;
  if (rig.audioRig?.subWall) {
    const sub = SPEAKER_PROFILES[rig.audioRig.speakerProfile ?? 'touring'].sub;
    for (const { x, z, level } of subwooferPositions(rig)) {
      if (level === 0) floorObstacles.push({
        left: x - sub.width / 2, right: x + sub.width / 2, back: z - sub.depth / 2, front: z + sub.depth / 2,
      });
    }
  }
  if (rig.venue === 'arena' || rig.venue === 'warehouse' || rig.venue === 'festival') {
    const rail = AUDIENCE_FRONT_RAILS.concert;
    const halfWidth = rig.stageWidth / 2 + (rig.venue === 'warehouse' ? 1 : 3);
    const pitEdge = rig.stageDepth / 2 + rail.offset - rail.depth / 2;
    floorObstacles.push({ left: -halfWidth, right: halfWidth, back: pitEdge, front: Infinity });
  }
  if (rig.venue === 'theatre') {
    const { halfWidth, rearZ } = computeVenueBounds(rig);
    const front = rig.stageDepth / 2;
    const rail = AUDIENCE_FRONT_RAILS.theatre;
    const pitEdge = front + rail.offset - rail.depth / 2;
    floorObstacles.push({ left: 1 - halfWidth, right: halfWidth - 1, back: pitEdge, front: rearZ });

    // Match the wall and the downstage face of its trim in buildTheatreHouse.
    const prosceniumZ = front - 1.5;
    const opening = Math.max(8, rig.stageWidth - 1.2) / 2;
    apronStart = prosceniumZ + 0.43 + 0.04;
    const insideWall = halfWidth - VENUE_WALL_THICKNESS.theatre / 2;
    floorObstacles.push(
      { left: -halfWidth, right: -opening, back: prosceniumZ - 0.4, front: apronStart },
      { left: opening, right: halfWidth, back: prosceniumZ - 0.4, front: apronStart },
      { left: -Infinity, right: -insideWall, back: prosceniumZ, front: rearZ },
      { left: insideWall, right: Infinity, back: prosceniumZ, front: rearZ },
    );
  }
  function place(edge: Edge, center: number, stairWidth: number) {
    const risers = stepCount(edge);
    const run = (risers - 1) * GOING;
    // Include a short clear approach at the foot of the flight.
    const foot = approachEnd(edge, run);
    const a = center - stairWidth / 2, b = center + stairWidth / 2;
    const near = Math.min(edge.fixed, foot), far = Math.max(edge.fixed, foot);
    const rect = edge.alongX ? { left: a, right: b, back: near, front: far }
      : { left: near, right: far, back: a, front: b };
    const intersects = (p: typeof rect) => p.left < rect.right - EPSILON && p.right > rect.left + EPSILON &&
      p.back < rect.front - EPSILON && p.front > rect.back + EPSILON;
    if (platforms.some(p => p.height > edge.bottom + EPSILON && intersects(p)) || occupied.some(intersects)) return false;
    if (booth && boothAtFlight(edge) && intersects(booth)) return false;
    if (edge.bottom === 0 && floorObstacles.some(intersects)) return false;
    if (edge.bottom > 0) {
      // The approach must end on the same lower walkable region as the shared edge.
      if (rect.left < xs[0] - EPSILON || rect.right > xs.at(-1)! + EPSILON ||
          rect.back < zs[0] - EPSILON || rect.front > zs.at(-1)! + EPSILON) return false;
      for (let z = 0; z < depth; z++) {
        if (zs[z] >= rect.front - EPSILON || zs[z + 1] <= rect.back + EPSILON) continue;
        for (let x = 0; x < width; x++) {
          if (xs[x] >= rect.right - EPSILON || xs[x + 1] <= rect.left + EPSILON) continue;
          if (regions[z * width + x] !== edge.lower) return false;
        }
      }
    }
    flights.push({ edge, center, width: stairWidth, risers, run });
    occupied.push(rect);
    return true;
  }

  // Public access belongs on the lowest deck with a clear downstage edge.
  const fronts = edges.filter(edge => edge.alongX && edge.side === 1 && edge.bottom === 0);
  for (const deck of platforms.sort((a, b) => a.height - b.height || b.front - a.front || a.left - b.left)) {
    const runs = fronts.filter(edge => edge.top === deck.height && Math.abs(edge.fixed - deck.front) <= EPSILON &&
      edge.start < deck.right - EPSILON && edge.end > deck.left + EPSILON);
    const preferredWidth = Math.min(1.2, (deck.right - deck.left) / 2 - 0.05);
    let placed = false;
    for (const fromRight of [false, true]) {
      const order = fromRight ? [...runs].reverse() : runs;
      let cornerPlaced = false;
      for (const edge of order) {
        const start = Math.max(deck.left, edge.start), end = Math.min(deck.right, edge.end);
        const stairWidth = Math.min(preferredWidth, end - start - 0.04);
        if (stairWidth < 0.42) continue;
        const center = fromRight ? end - stairWidth / 2 - 0.02 : start + stairWidth / 2 + 0.02;
        if (place(edge, center, stairWidth)) {
          cornerPlaced = true;
          break;
        }
      }
      if (!cornerPlaced) {
        // Turn the flight outward at the same corner if straight ahead would cross the pit or a sub.
        const side = fromRight ? 1 : -1;
        const fixed = fromRight ? deck.right : deck.left;
        for (const edge of edges) {
          if (edge.alongX || edge.side !== side || edge.bottom !== 0 || edge.top !== deck.height ||
              Math.abs(edge.fixed - fixed) > EPSILON || edge.end < deck.front - EPSILON) continue;
          const end = Math.min(deck.front, edge.end);
          const start = Math.max(deck.back, edge.start);
          const clearStart = apronStart !== undefined && end > apronStart ? Math.max(start, apronStart) : start;
          const stairWidth = Math.min(1.2, end - clearStart - 0.04);
          if (stairWidth >= 0.42 && place(edge, end - stairWidth / 2 - 0.02, stairWidth)) {
            cornerPlaced = true;
            break;
          }
        }
      }
      placed ||= cornerPlaced;
    }
    if (placed) break;
  }

  const transitions = edges.filter(edge => edge.bottom > 0 && edge.top - edge.bottom > 0.4 + EPSILON);
  transitions.sort((a, b) => (b.end - b.start) - (a.end - a.start));
  type StairApproach = { edge: Edge; start: number; end: number; width: number };
  const approaches = new Map<string, StairApproach[]>();
  function addApproach(choices: StairApproach[], edge: Edge, start: number, end: number) {
    const width = Math.min(1.2, end - start - 0.05);
    if (width >= 0.42) choices.push({ edge, start, end, width });
  }
  for (const edge of transitions) {
    const key = `${edge.upper}:${edge.lower}`;
    let choices = approaches.get(key);
    if (!choices) approaches.set(key, choices = []);
    addApproach(choices, edge, edge.start, edge.end);
    if (!booth || !boothAtFlight(edge)) continue;
    const foot = approachEnd(edge, (stepCount(edge) - 1) * GOING);
    const crossStart = edge.alongX ? booth.back : booth.left;
    const crossEnd = edge.alongX ? booth.front : booth.right;
    if (Math.max(edge.fixed, foot) <= crossStart || Math.min(edge.fixed, foot) >= crossEnd) continue;
    const blockedStart = edge.alongX ? booth.left : booth.back;
    const blockedEnd = edge.alongX ? booth.right : booth.front;
    addApproach(choices, edge, edge.start, Math.min(edge.end, blockedStart));
    addApproach(choices, edge, Math.max(edge.start, blockedEnd), edge.end);
  }
  // Finish one landing before nearby stairs can take its only clear approach.
  for (const choices of approaches.values()) {
    choices.sort((a, b) => b.width - a.width);
    for (const { edge, start, end, width } of choices) {
      const inset = width / 2 + 0.02;
      if ([(start + end) / 2, start + inset, end - inset].some(center => place(edge, center, width))) break;
    }
  }
  return { edges, flights };
}

const unitBox = new THREE.BoxGeometry(1, 1, 1);
const boxPositions = unitBox.getAttribute('position').array;
const boxNormals = unitBox.getAttribute('normal').array;
const boxIndices = unitBox.index!.array;
const boxVertices = boxPositions.length / 3;

/** Append rectangular stock in edge coordinates, then submit a single indexed mesh per material. */
class Stock {
  private readonly bars: Array<{
    edge: Edge; u: number; y0: number; v0: number; y1: number; v1: number; width: number; thickness: number;
  }> = [];

  bar(edge: Edge, u: number, y0: number, v0: number, y1: number, v1: number, width: number, thickness: number) {
    this.bars.push({ edge, u, y0, v0, y1, v1, width, thickness });
  }

  addTo(group: THREE.Group, name: string, material: THREE.Material, role: ExportRole) {
    if (!this.bars.length) return;
    const count = this.bars.length * boxVertices;
    const points = new Float32Array(count * 3), normals = new Float32Array(count * 3);
    const IndexArray = count > 65535 ? Uint32Array : Uint16Array;
    const indices = new IndexArray(this.bars.length * boxIndices.length);
    for (let bar = 0; bar < this.bars.length; bar++) {
      const { edge, u, y0, v0, y1, v1, width, thickness } = this.bars[bar];
      const base = bar * boxVertices;
      const dy = y1 - y0, dv = v1 - v0;
      const length = Math.hypot(dy, dv);
      const cos = dv / length, sin = dy / length;
      const y = (y0 + y1) / 2, v = edge.fixed + edge.side * (v0 + v1) / 2;
      const handedness = edge.alongX ? edge.side : -edge.side;
      for (let i = 0; i < boxPositions.length; i += 3) {
        const along = u + boxPositions[i] * width * handedness;
        const outward = v + edge.side * (boxPositions[i + 2] * dv - boxPositions[i + 1] * sin * thickness);
        const height = y + boxPositions[i + 2] * dy + boxPositions[i + 1] * cos * thickness;
        const normalAlong = boxNormals[i] * handedness;
        const normalOut = edge.side * (boxNormals[i + 2] * cos - boxNormals[i + 1] * sin);
        const p = base * 3 + i;
        points[p] = edge.alongX ? along : outward;
        points[p + 1] = height;
        points[p + 2] = edge.alongX ? outward : along;
        normals[p] = edge.alongX ? normalAlong : normalOut;
        normals[p + 1] = boxNormals[i + 2] * sin + boxNormals[i + 1] * cos;
        normals[p + 2] = edge.alongX ? normalOut : normalAlong;
      }
      const offset = bar * boxIndices.length;
      for (let i = 0; i < boxIndices.length; i++) indices[offset + i] = base + boxIndices[i];
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(points, 3));
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    const mesh = withExportRole(new THREE.Mesh(geometry, material), role);
    mesh.name = name;
    mesh.userData.noBatch = true;
    group.add(mesh);
  }
}

export function buildDeckAccess(rig: RigConfig, mats: SharedMaterials, layout = layoutDeckAccess(rig)) {
  const group = withExportRole(new THREE.Group(), 'stage');
  group.name = 'Deck access';
  const treads = new Stock(), stairs = new Stock(), rails = new Stock();
  for (const { edge, center, width, risers, run } of layout.flights) {
    const { top, bottom } = edge;
    const rise = (top - bottom) / risers;
    for (let i = 1; i < risers; i++) {
      const y = top - i * rise, front = i * GOING;
      treads.bar(edge, center, y - 0.021, front - GOING, y - 0.021, front, width, 0.042);
    }
    // The deck forms the top landing. Closed riser faces join every tread to the next level.
    for (let i = 0; i < risers; i++) {
      const y = top - (i + 1) * rise;
      stairs.bar(edge, center, y, i * GOING - 0.019, y + rise, i * GOING - 0.019, width, 0.038);
    }
    for (const side of [-1, 1]) {
      const u = center + side * (width / 2 - 0.037);
      stairs.bar(edge, u, top - Math.min(0.11, rise), 0, bottom + 0.044, run, 0.075, 0.085);
      const railY = 0.94;
      const posts = Math.max(1, Math.ceil(run / 1.4));
      for (let i = 0; i <= posts; i++) {
        const t = i / posts, v = run * t;
        const y = top - (top - bottom) * t;
        stairs.bar(edge, u, Math.max(bottom, y - Math.min(0.1, (rise + 0.022) * t)), v, y + railY, v, 0.043, 0.043);
      }
      stairs.bar(edge, u, top + railY, 0, bottom + railY, run, 0.048, 0.048);
      stairs.bar(edge, u, top + 0.5, 0, bottom + 0.5, run, 0.034, 0.034);
    }
  }

  function guard(edge: Edge, a: number, b: number) {
    if (b - a < 0.08) return;
    const { top } = edge, v = -0.048;
    const bays = Math.ceil((b - a) / 1.6);
    const setback = Math.min(0.03, (b - a) / 4);
    for (let i = 0; i <= bays; i++) {
      const u = a + setback + (b - a - 2 * setback) * (i / bays);
      rails.bar(edge, u, top, v, top + GUARD_HEIGHT, v, 0.044, 0.044);
    }
    for (const y of [top + 0.54, top + GUARD_HEIGHT]) {
      rails.bar(edge, (a + b) / 2, y - 0.02, v, y + 0.02, v, b - a, 0.042);
    }
  }
  for (const edge of layout.edges) {
    if ((edge.alongX && edge.side === 1) || edge.top - edge.bottom <= 1 + EPSILON) continue;
    let start = edge.start;
    const openings = layout.flights.filter(flight => flight.edge === edge).sort((a, b) => a.center - b.center);
    for (const { center, width } of openings) {
      guard(edge, start, center - width / 2);
      start = center + width / 2;
    }
    guard(edge, start, edge.end);
  }
  treads.addTo(group, 'Stair treads', mats.darkSteel, 'stage');
  stairs.addTo(group, 'Stair stringers, risers and handrails', mats.aluminumTruss, 'stage');
  rails.addTo(group, 'Deck guard rails', mats.aluminumTruss, 'stage');
  return group;
}

function buildSkirt(edges: Edge[], material: THREE.Material) {
  const runs = edges.filter(edge => edge.top - edge.bottom - FRAME_HEIGHT > EPSILON)
    .map(edge => ({ edge, columns: Math.min(180, Math.max(1, Math.round((edge.end - edge.start) / 0.18))) * 4 }));
  const columnsTotal = runs.reduce((sum, run) => sum + run.columns, 0);
  const count = (columnsTotal + runs.length) * 3;
  const positions = new Float32Array(count * 3), normals = new Float32Array(count * 3);
  const IndexArray = count > 65535 ? Uint32Array : Uint16Array;
  const indices = new IndexArray(columnsTotal * 12);
  const depths = [0, 0.0165, 0.033, 0.0165], slopes = [0, 0.0165, 0, -0.0165];
  const drape = [0, 0.82, 1];
  let base = 0, index = 0;
  for (const { edge, columns } of runs) {
    const height = edge.top - edge.bottom - FRAME_HEIGHT;
    const step = (edge.end - edge.start) / columns;
    const rows = [edge.top - FRAME_HEIGHT + 0.002, edge.bottom + height * 0.68,
      edge.bottom + Math.min(0.012, height * 0.1)];
    const forward = edge.alongX === (edge.side === 1);
    for (let i = 0; i <= columns; i++) {
      const along = edge.start + step * i, phase = i % 4;
      for (let row = 0; row < 3; row++) {
        const p = (base + i * 3 + row) * 3;
        const out = edge.fixed + edge.side * (0.014 + drape[row] * depths[phase]);
        const tilt = -drape[row] * slopes[phase] / step;
        positions[p] = edge.alongX ? along : out;
        positions[p + 1] = rows[row];
        positions[p + 2] = edge.alongX ? out : along;
        normals[p] = edge.alongX ? tilt : edge.side;
        normals[p + 2] = edge.alongX ? edge.side : tilt;
      }
      if (i === 0) continue;
      for (let j = 0; j < 2; j++) {
        const a = base + i * 3 + j - 3, b = a + 1, c = a + 4, d = a + 3;
        indices[index++] = a;
        indices[index++] = forward ? b : d;
        indices[index++] = forward ? d : b;
        indices[index++] = b;
        indices[index++] = forward ? c : d;
        indices[index++] = forward ? d : c;
      }
    }
    base += (columns + 1) * 3;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  const mesh = withExportRole(new THREE.Mesh(geometry, material), 'preview');
  mesh.name = 'Pleated deck skirt';
  mesh.userData.noBatch = true;
  return mesh;
}

const panelHook: ShaderHookDescriptor = {
  id: 'deck-panels',
  cacheKey: '|stageforge-deck-panels-v1',
  // Wet Deck inserts its base roughness after the same chunk. Apply the panels
  // first so their wear and seams run after that base in the resulting shader.
  order: 9,
  patch(shader) {
    const common = { anchor: '#include <common>', replacement: '#include <common>\nvarying vec2 vDeckMetres;' };
    applyAtomicShaderPatch(shader, panelHook.id, {
      vertex: [common, {
        anchor: '#include <begin_vertex>',
        replacement: '#include <begin_vertex>\nvDeckMetres = position.xz;',
      }],
      fragment: [common, { anchor: '#include <color_fragment>', replacement: `
      #include <color_fragment>
      vec2 deckPanel = vDeckMetres / vec2(2.0, 1.0);
      vec2 deckGap = abs(fract(deckPanel + 0.5) - 0.5);
      vec2 deckAA = max(fwidth(deckPanel), vec2(0.0001));
      vec2 deckGroove = (1.0 - smoothstep(vec2(0.001), deckAA + vec2(0.0035), deckGap))
        * (1.0 - smoothstep(vec2(0.18), vec2(0.48), deckAA));
      float deckSeam = max(deckGroove.x, deckGroove.y);
      diffuseColor.rgb *= 1.0 - 0.58 * deckSeam;
    ` }, { anchor: '#include <roughnessmap_fragment>', replacement: `
      #include <roughnessmap_fragment>
      float deckWear = sin(vDeckMetres.x * 11.0 + sin(vDeckMetres.y * 3.8))
        * sin(vDeckMetres.y * 26.0 + vDeckMetres.x * 2.1);
      float deckWearFade = 1.0 - smoothstep(0.01, 0.045, max(fwidth(vDeckMetres.x), fwidth(vDeckMetres.y)));
      roughnessFactor = clamp(roughnessFactor + deckWear * deckWearFade * 0.07 + deckSeam * 0.14, 0.0, 1.0);
    ` }],
    });
  },
};

const details = new WeakMap<THREE.Group, {
  fallback: THREE.Object3D;
  root: THREE.Group;
  hidden: THREE.Object3D;
  skirtMaterial: THREE.Material;
}>();

export function updateDeckDetail(assembly: THREE.Group, fallback: THREE.Object3D, rig: RigConfig,
  mats: SharedMaterials, enabled: boolean, desktop: boolean, authoredRig = rig) {
  if (enabled) registerShaderHook(mats.stageDeck, panelHook);
  else unregisterShaderHook(mats.stageDeck, panelHook.id);

  let detail = details.get(assembly);
  if (detail && detail.fallback !== fallback) {
    detail.root.removeFromParent();
    detail.root.traverse(object => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    detail.skirtMaterial.dispose();
    details.delete(assembly);
    detail = undefined;
  }
  if (!detail && enabled) {
    const layout = layoutDeckAccess(rig, authoredRig);
    if (!layout.edges.length) return;
    const root = new THREE.Group();
    root.name = 'Deck detail';
    root.userData.kind = 'deckDetail';
    root.userData.staticDeck = true;
    const frame = new Stock();
    for (const edge of layout.edges) {
      const h = Math.min(FRAME_HEIGHT, edge.top - edge.bottom);
      frame.bar(edge, (edge.start + edge.end) / 2, edge.top - h, 0.012, edge.top + 0.003, 0.012,
        edge.end - edge.start, 0.047);
    }
    frame.addTo(root, 'Aluminium deck frame', mats.aluminumTruss, 'preview');
    const velvet = desktop ? createPleatedVelvetMaterial(0x131318, 0x3b3a3c)
      : new THREE.MeshStandardMaterial({ color: 0x141419, roughness: 0.93 });
    velvet.side = THREE.FrontSide;
    root.add(buildSkirt(layout.edges, velvet), buildDeckAccess(rig, mats, layout));

    const hidden = rig.platforms ? fallback.getObjectByName('Deck fascia')! : fallback;
    if (!rig.platforms) {
      const top = withExportRole(new THREE.Mesh(new THREE.PlaneGeometry(rig.stageWidth, rig.stageDepth), mats.stageDeck), 'preview');
      top.geometry.rotateX(-Math.PI / 2);
      top.position.y = rig.stageHeight;
      top.name = 'Panelled deck surface';
      top.userData.noBatch = true;
      root.add(top);
    }
    assembly.add(root);
    detail = { fallback, root, hidden, skirtMaterial: velvet };
    details.set(assembly, detail);
  }
  if (detail) {
    detail.hidden.visible = !enabled;
    detail.root.visible = enabled;
  }
}

export function showProceduralDeck(assembly: THREE.Group | undefined, material: THREE.MeshStandardMaterial) {
  const detail = assembly && details.get(assembly);
  const restorePanels = unregisterShaderHook(material, panelHook.id);
  const detailVisible = detail?.root.visible;
  const fallbackVisible = detail?.hidden.visible;
  if (detail) {
    detail.root.visible = false;
    detail.hidden.visible = true;
  }
  return () => {
    if (detail) {
      detail.root.visible = detailVisible!;
      detail.hidden.visible = fallbackVisible!;
    }
    if (restorePanels) registerShaderHook(material, panelHook);
  };
}
