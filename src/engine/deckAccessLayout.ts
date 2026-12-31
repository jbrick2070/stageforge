import { sceneryFeet } from '../data/easyPieces';
import { getPlatforms, stageSurfaceHeight } from '../data/stageDesign';
import { DJ_BOOTH_DEPTH, DJ_BOOTH_HEIGHT, DJ_BOOTH_STRIP_DEPTH, DJ_BOOTH_STRIP_Z, DJ_BOOTH_WIDTH, DJ_BOOTH_Z,
  subwooferPositions } from '../data/stageEquipment';
import { SPEAKER_PROFILES } from '../data/speakerProfiles';
import { AUDIENCE_FRONT_RAILS, computeVenueBounds, VENUE_WALL_THICKNESS } from '../data/venueBounds';
import {
  axisAlignedRectToOriented,
  orientedRectsOverlap,
  type AuthoredAccessReservations,
  type AuthoredGuardRailOpening,
} from '../data/venueAccessDrapes';
import type { RigConfig } from '../types/show';
import { DEFAULT_GOING, type AccessEdge as Edge } from './deckAccessGeometry';

export const EPSILON = 1e-6;
const GOING = DEFAULT_GOING;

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
export function layoutDeckAccess(rig: RigConfig, authoredRig = rig, authoredAccess?: AuthoredAccessReservations) {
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
  const authoredOpenings: readonly AuthoredGuardRailOpening[] = authoredAccess?.guardRailOpenings ?? [];
  if (authoredAccess?.replaceAutoAccess) {
    return { edges, flights, authoredOpenings };
  }
  const reservedBoxes = authoredAccess?.reservedBoxes;
  const occupied: Array<{ left: number; right: number; back: number; front: number }> = [];
  if (authoredRig.name === 'Easy Build stage') {
    for (const prop of authoredRig.props ?? []) {
      for (const foot of sceneryFeet(prop.kind, prop.x, prop.z, prop.scale, prop.rotation)) {
        let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const pt of foot.corners) {
          if (pt.x < minX) minX = pt.x;
          if (pt.x > maxX) maxX = pt.x;
          if (pt.z < minZ) minZ = pt.z;
          if (pt.z > maxZ) maxZ = pt.z;
        }
        occupied.push({ left: minX - 0.3, right: maxX + 0.3, back: minZ - 0.3, front: maxZ + 0.3 });
      }
    }
  }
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
    if (reservedBoxes?.length) {
      const flightObb = axisAlignedRectToOriented(rect.left, rect.right, rect.back, rect.front, edge.bottom, edge.top);
      if (reservedBoxes.some(box => orientedRectsOverlap(flightObb, box))) return false;
    }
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

  const connected = new Set<string>();
  const transitions = edges.filter(edge => edge.bottom > 0 && edge.top - edge.bottom > 0.4 + EPSILON);
  transitions.sort((a, b) => (b.end - b.start) - (a.end - a.start));
  function placeAlong(edge: Edge, start: number, end: number) {
    const stairWidth = Math.min(1.2, end - start - 0.05);
    if (stairWidth < 0.42) return false;
    const inset = stairWidth / 2 + 0.02;
    return [(start + end) / 2, start + inset, end - inset].some(center => place(edge, center, stairWidth));
  }
  for (const edge of transitions) {
    const key = `${edge.upper}:${edge.lower}`;
    if (connected.has(key)) continue;
    if (placeAlong(edge, edge.start, edge.end)) {
      connected.add(key);
      continue;
    }
    if (!booth || !boothAtFlight(edge)) continue;
    const foot = approachEnd(edge, (stepCount(edge) - 1) * GOING);
    const crossStart = edge.alongX ? booth.back : booth.left;
    const crossEnd = edge.alongX ? booth.front : booth.right;
    if (Math.max(edge.fixed, foot) <= crossStart || Math.min(edge.fixed, foot) >= crossEnd) continue;
    const blockedStart = edge.alongX ? booth.left : booth.back;
    const blockedEnd = edge.alongX ? booth.right : booth.front;
    if (placeAlong(edge, edge.start, Math.min(edge.end, blockedStart)) ||
        placeAlong(edge, Math.max(edge.start, blockedEnd), edge.end)) connected.add(key);
  }
  return { edges, flights, authoredOpenings };
}
