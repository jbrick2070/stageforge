import * as THREE from 'three';
import { withExportRole } from '../../engine/exportRole';
import type { FireworkFamily, SpectacleDocument, SpectacleRack, SpectacleRgb } from '../../types/spectacleTypes';
import { resolveActivePrograms } from '../core/programScheduler';
import { hashString } from '../core/spectacleMath';
import type {
  SpectacleCost,
  SpectacleFlashRequest,
  SpectacleFrame,
  SpectacleScheduleView,
  SpectacleSubsystem,
  SpectacleXrLevel,
} from '../core/spectacleTypes';
import {
  buildBurstStars,
  caliberFromSizeM,
  CROSSETTE_SPLIT_S,
  dragPosition,
  dragVelocity,
  FIREWORK_FAMILY_PROFILES,
  FIREWORKS_SENTINEL,
  normalizeStarCount,
  SKY_FLASH_TAU_S,
  SKY_FLASH_WINDOW_S,
  sizeFromCaliberMm,
  solveLiftTimeMs,
  STAR_RECORD_FLOATS,
  STAR_ROLE,
  tierStarCap,
  type Vec3,
} from './effectLibrary';
import {
  createFireworkQuadGeometry,
  createFireworkSharedUniforms,
  createHeadMaterial,
  createShellTable,
  createStarMaterial,
  createTrailMaterial,
  FIREWORK_INSTANCE_BYTES,
  SHELL_TABLE_WIDTH,
  STAR_FRAME_LUMA,
  STAR_IGNITION_S,
  STAR_MIN_VISIBLE,
  type FireworkSharedUniforms,
} from './fireworkShader';
import {
  compileFireworkDocument,
  compileShell,
  FIREWORK_POOLS,
  liveShellsAt,
  listShowBursts,
  type CompiledFireworkProgram,
  type CompiledShell,
  type ShowBurst,
} from './shellCompiler';

/**
 * Wave F3 outdoor sky-firework subsystem (lazy chunk, channel `'fireworks'`). VIRTUAL PREVIEW ONLY — never a firing
 * system: no cue / module / pin export, no DMX / network / device / IPC path exists anywhere in this module graph.
 *
 * Pools (plan §5.8 / §5.6):
 *  - desktop: 3 draws — heads (`128` quads = 256 tris) + trails (`4,096` quads = 8,192 tris) + stars
 *    (`24,576` quads = 49,152 tris) = 57,600 tris; instance buffers `28,800 × 48 B = 1,382,400 B`;
 *  - XR-lite: 1 draw — `<= 512` shared quads = 1,024 tris at L0–L1, `256` quads = 512 tris at L2–L4, 0 suppressed.
 * Every buffer is a pure function of `frame.showMs` + the active programs (+ the Studio "Test Launch" preview on the
 * preview clock, auto-cleared on blackout and offline export), so a direct seek equals a linear playthrough —
 * crossette children included. Zero `THREE.Light`s (`FL12`): each break adds `L · e^(−(t − tb) / 120 ms)` to the
 * `'fireworks'` room channel of the single `RoomFlashGovernor` (`FL5`).
 */
export { FIREWORKS_SENTINEL };

export const FIREWORK_DESKTOP_QUADS = FIREWORK_POOLS.heads + FIREWORK_POOLS.trails + FIREWORK_POOLS.stars;
export const FIREWORK_GPU_BUFFER_BYTES = FIREWORK_DESKTOP_QUADS * FIREWORK_INSTANCE_BYTES;
export const FIREWORK_SHELL_TABLE_BYTES = FIREWORK_POOLS.shellSlots * SHELL_TABLE_WIDTH * 16;
/** Studio test-launch defaults. */
export const FIREWORK_PREVIEW_HEIGHT_M = 90;
export const FIREWORK_PREVIEW_CALIBER_MM = 100;
const PREVIEW_CACHE_MAX = 32;
/** Hot-white ignition colour every star starts at (the shader mixes it towards the shell colour over 250 ms). */
const IGNITION_RGB: Vec3 = [1, 0.95, 0.85];


export function fireworkXrQuadCap(level: SpectacleXrLevel): number {
  if (level === 'suppressed') return 0;
  return level <= 1 ? FIREWORK_POOLS.xrQuadsL0 : FIREWORK_POOLS.xrQuadsL2;
}

/** Exact pool arithmetic (`'desktop'` or an XR-lite level). */
export function fireworkPoolCost(mode: 'desktop' | SpectacleXrLevel): SpectacleCost {
  if (mode === 'desktop') return { drawCalls: 3, triangles: FIREWORK_DESKTOP_QUADS * 2 };
  const quads = fireworkXrQuadCap(mode);
  return { drawCalls: quads > 0 ? 1 : 0, triangles: quads * 2 };
}

/** Studio "Test Launch" request (preview clock). */
export interface FireworkPreviewShot {
  rackId: string;
  family: FireworkFamily;
  rgb: SpectacleRgb;
  heightM: number;
  caliberMm: number;
  startClockMs: number;
}

interface LiveShell {
  shell: CompiledShell;
  /** Program-relative time (ms). */
  t: number;
  primary: boolean;
  slot: number;
  starOff: number;
  stars: number;
  trailOff: number;
  trails: number;
}

interface Owner {
  off: number;
  count: number;
  tag: string;
}

/** First gap of `count` in sorted `[off, end)` intervals (or the largest gap, trimmed). */
function fitRange(used: Array<[number, number]>, capacity: number, count: number): [number, number] {
  used.sort((a, b) => a[0] - b[0]);
  let cursor = 0;
  let best = -1;
  let bestSize = 0;
  for (let j = 0; j <= used.length; j++) {
    const end = j < used.length ? used[j][0] : capacity;
    const size = end - cursor;
    if (size >= count) return [cursor, count];
    if (size > bestSize) { bestSize = size; best = cursor; }
    if (j < used.length) cursor = Math.max(cursor, used[j][1]);
  }
  return [best, bestSize];
}

const overlaps = (used: Array<[number, number]>, off: number, count: number) => used.some(([a, b]) => off < b && a < off + count);

export class FireworkSystem implements SpectacleSubsystem {
  readonly id = 'fireworks';
  readonly channel = 'fireworks' as const;
  readonly group = new THREE.Group();
  readonly shared: FireworkSharedUniforms;
  readonly shellTable: THREE.DataTexture;
  readonly shellData: Float32Array;
  readonly starMaterial: THREE.ShaderMaterial;
  readonly trailMaterial: THREE.ShaderMaterial;
  readonly headMaterial: THREE.ShaderMaterial;
  readonly starGeometry: THREE.InstancedBufferGeometry;
  readonly trailGeometry: THREE.InstancedBufferGeometry;
  readonly headGeometry: THREE.InstancedBufferGeometry;
  readonly xrGeometry: THREE.InstancedBufferGeometry;
  readonly starMesh: THREE.Mesh;
  readonly trailMesh: THREE.Mesh;
  readonly headMesh: THREE.Mesh;
  readonly xrMesh: THREE.Mesh;
  private doc: SpectacleDocument | null = null;
  private compiled = new Map<string, CompiledFireworkProgram>();
  private racks = new Map<string, SpectacleRack>();
  private durations = new Map<string, number>();
  private tierCap = tierStarCap('high');
  private tier = 'high';
  private schedule: SpectacleScheduleView | null = null;
  private master = 1;
  private blackedOut = false;
  private xr = false;
  private xrLevel: SpectacleXrLevel = 0;
  private active = false;
  private disposed = false;
  private live: LiveShell[] = [];
  private prevSlots: number[] = [];
  private starOwners: Owner[] = [];
  private trailOwners: Owner[] = [];
  private headCount = 0;
  private readonly slotUsed = new Uint8Array(FIREWORK_POOLS.shellSlots);
  private readonly previewCache = new Map<string, CompiledShell>();
  private readonly scratchLive: CompiledShell[] = [];
  private readonly viewport = new THREE.Vector4();
  private bursts: { key: unknown[]; list: ShowBurst[] } | null = null;

  constructor() {
    this.group.name = 'stageforge-spectacle-fireworks';
    const table = createShellTable(FIREWORK_POOLS.shellSlots);
    this.shellTable = table.texture;
    this.shellData = table.data;
    this.shared = createFireworkSharedUniforms(this.shellTable);
    this.starMaterial = createStarMaterial(this.shared);
    this.trailMaterial = createTrailMaterial(this.shared);
    this.headMaterial = createHeadMaterial(this.shared);
    this.headGeometry = createFireworkQuadGeometry(FIREWORK_POOLS.heads);
    this.trailGeometry = createFireworkQuadGeometry(FIREWORK_POOLS.trails);
    this.starGeometry = createFireworkQuadGeometry(FIREWORK_POOLS.stars);
    this.xrGeometry = createFireworkQuadGeometry(FIREWORK_POOLS.xrQuadsL0);
    this.trailMesh = this.mesh(this.trailGeometry, this.trailMaterial, 'firework-trails', 4);
    this.starMesh = this.mesh(this.starGeometry, this.starMaterial, 'firework-stars', 5);
    this.headMesh = this.mesh(this.headGeometry, this.headMaterial, 'firework-heads', 6);
    // XR-lite shares the star material (same program: XR entry compiles nothing new, `FL12`).
    this.xrMesh = this.mesh(this.xrGeometry, this.starMaterial, 'firework-xr', 5);
  }

  private mesh(geometry: THREE.BufferGeometry, material: THREE.Material, name: string, order: number): THREE.Mesh {
    const mesh = withExportRole(new THREE.Mesh(geometry, material), 'stage');
    mesh.name = `stageforge-spectacle-${name}`;
    mesh.frustumCulled = false;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = order;
    mesh.visible = false;
    // Projected pixel clamps need the CURRENT viewport (per eye in XR, physical pixels).
    mesh.onBeforeRender = (renderer) => {
      renderer.getCurrentViewport(this.viewport);
      if (this.viewport.z > 0 && this.viewport.w > 0) this.shared.uViewport.value.set(this.viewport.z, this.viewport.w);
    };
    this.group.add(mesh);
    return mesh;
  }

  prepare(doc: SpectacleDocument): void {
    if (this.disposed) return;
    this.doc = doc;
    this.racks = new Map((doc.fireworkRacks ?? []).map((r) => [r.id, r]));
    this.durations = new Map((doc.programs ?? []).map((p) => [p.id, p.durationMs]));
    this.recompile();
  }

  private recompile(): void {
    this.compiled = compileFireworkDocument(this.doc, { tier: this.tier });
    this.bursts = null;
    this.previewCache.clear();
    this.reset();
  }

  /** Compiled programs (diagnostics / tests). */
  getCompiled(): ReadonlyMap<string, CompiledFireworkProgram> {
    return this.compiled;
  }

  /** Every audible break on the take (cached per timeline / cue / program identity). */
  getShowBursts(schedule: SpectacleScheduleView | null): ShowBurst[] {
    if (!schedule) return [];
    const key = [schedule.timeline, schedule.cues, schedule.programs, this.compiled];
    if (!this.bursts || this.bursts.key.some((k, i) => k !== key[i])) {
      this.bursts = { key, list: listShowBursts(this.compiled, schedule.timeline, schedule.cues, schedule.programs) };
    }
    return this.bursts.list;
  }

  private previewShell(shot: FireworkPreviewShot): CompiledShell | null {
    const rack = this.racks.get(shot.rackId);
    if (!rack) return null;
    const key = `pv:${shot.startClockMs}:${shot.rackId}:${shot.family}`;
    let shell = this.previewCache.get(key);
    if (!shell) {
      const caliberMm = caliberFromSizeM(sizeFromCaliberMm(shot.caliberMm));
      const lift = shot.family === 'mine' ? 0 : solveLiftTimeMs(shot.heightM, caliberMm);
      shell = compileShell({
        id: 'preview', rackId: shot.rackId, family: shot.family, launchMs: 0, burstMs: lift, direction: [0, 1, 0],
        burstHeightM: shot.heightM, sizeM: sizeFromCaliberMm(shot.caliberMm), rgb: [...shot.rgb], seed: hashString(key),
      }, rack, key, { tier: this.tier });
      if (this.previewCache.size >= PREVIEW_CACHE_MAX) this.previewCache.delete(this.previewCache.keys().next().value!);
      this.previewCache.set(key, shell);
    }
    return shell;
  }

  /**
   * `L7`: burst point / lift / size / seed of a Studio Test Launch shell — the SAME compiled shell the visual system
   * draws (rack quaternion, caliber rounding and lift solver included), so the preview boom matches the picture.
   */
  previewBurst(shot: FireworkPreviewShot): { burstM: Vec3; liftMs: number; family: FireworkFamily; sizeM: number; seed: number } | null {
    const shell = this.previewShell(shot);
    return shell ? { burstM: shell.burstM, liftMs: shell.emitMs - shell.launchMs, family: shell.family, sizeM: shell.sizeM, seed: shell.seed } : null;
  }

  /** Collect live shells: first active program = primary (compiled placements), then others, then previews. */
  private collect(frame: SpectacleFrame): LiveShell[] {
    const out: LiveShell[] = [];
    const push = (shell: CompiledShell, t: number, primary: boolean) =>
      out.push({ shell, t, primary, slot: -1, starOff: -1, stars: 0, trailOff: -1, trails: 0 });
    let primary = true;
    for (const p of frame.programs ?? []) {
      const prog = this.compiled.get(p.programId);
      if (!prog) continue;
      for (const s of liveShellsAt(prog, p.programMs, this.scratchLive)) push(s, p.programMs, primary);
      primary = false;
    }
    const preview = frame.offline ? null : frame.preview;
    const clock = frame.flash?.clockMs ?? 0;
    if (preview?.program) {
      const prog = this.compiled.get(preview.program.programId);
      const ms = clock - preview.program.startClockMs;
      if (prog && ms >= 0 && ms < (this.durations.get(prog.programId) ?? 0)) {
        for (const s of liveShellsAt(prog, ms, this.scratchLive)) push(s, ms, primary);
        primary = false;
      }
    }
    for (const shot of (preview?.fireworks ?? []) as readonly FireworkPreviewShot[]) {
      const shell = this.previewShell(shot);
      const t = clock - shot.startClockMs;
      if (shell && t >= 0 && t < shell.endMs) push(shell, t, false);
    }
    return out;
  }

  /** Assign shell-table slots and pool ranges (compiled placements for the primary program, first-fit otherwise). */
  private allocate(live: LiveShell[]): LiveShell[] {
    this.slotUsed.fill(0);
    const starsUsed: Array<[number, number]> = [];
    const trailsUsed: Array<[number, number]> = [];
    const kept: LiveShell[] = [];
    for (const l of live) {
      const s = l.shell;
      let slot = l.primary && s.slot >= 0 && !this.slotUsed[s.slot] ? s.slot : -1;
      if (slot < 0) slot = this.slotUsed.indexOf(0);
      if (slot < 0 || (l.primary && s.slot < 0)) continue;
      this.slotUsed[slot] = 1;
      l.slot = slot;
      const wantStars = l.primary ? s.stars : s.starsRequested;
      if (wantStars > 0) {
        let off = l.primary ? s.starOffset : -1;
        let count = wantStars;
        if (off < 0 || overlaps(starsUsed, off, count)) [off, count] = fitRange(starsUsed, FIREWORK_POOLS.stars, wantStars);
        count = normalizeStarCount(s.family, count);
        if (off >= 0 && count > 0) { starsUsed.push([off, off + count]); l.starOff = off; l.stars = count; }
      }
      const wantTrails = s.family === 'comet' ? (l.primary ? s.trails : s.trailsRequested) : Math.min(l.primary ? s.trails : s.trailsRequested, l.stars);
      if (wantTrails > 0) {
        let off = l.primary ? s.trailOffset : -1;
        let count = wantTrails;
        if (off < 0 || overlaps(trailsUsed, off, count)) [off, count] = fitRange(trailsUsed, FIREWORK_POOLS.trails, wantTrails);
        if (off >= 0 && count > 0) { trailsUsed.push([off, off + count]); l.trailOff = off; l.trails = count; }
      }
      kept.push(l);
    }
    return kept;
  }

  private claim(owners: Owner[], off: number, count: number, tag: string): boolean {
    const hit = owners.findIndex((o) => o.off === off && o.count === count && o.tag === tag);
    if (hit >= 0) return false;
    for (let i = owners.length - 1; i >= 0; i--) {
      const o = owners[i];
      if (off < o.off + o.count && o.off < off + count) owners.splice(i, 1);
    }
    owners.push({ off, count, tag });
    return true;
  }

  private writeInstances(l: LiveShell): void {
    const s = l.shell;
    const tag = `${s.key}|${l.slot}`;
    const needStars = l.stars > 0 && this.claim(this.starOwners, l.starOff, l.stars, `${tag}|${l.stars}`);
    const needTrails = l.trails > 0 && this.claim(this.trailOwners, l.trailOff, l.trails, `${tag}|${l.stars}|${l.trails}`);
    if (!needStars && !needTrails) return;
    const recs = l.stars > 0
      ? buildBurstStars({ family: s.family, stars: l.stars, radiusM: s.sizeM / 2, axis: s.axis, seed: s.seed, caliberMm: s.caliberMm })
      : new Float32Array(0);
    if (needStars) this.writeRecords(this.starGeometry, l.starOff, l.stars, (i) => i, recs, l.slot, s.keyHash);
    if (needTrails) {
      if (s.family === 'comet') this.writeCometTail(l);
      else this.writeRecords(this.trailGeometry, l.trailOff, l.trails, (j) => Math.floor((j * l.stars) / l.trails), recs, l.slot, s.keyHash);
    }
  }

  private writeRecords(
    geometry: THREE.InstancedBufferGeometry, off: number, count: number, pick: (i: number) => number,
    recs: Float32Array, slot: number, keyHash: number,
  ): void {
    const a = geometry.getAttribute('iA') as THREE.InstancedBufferAttribute;
    const b = geometry.getAttribute('iB') as THREE.InstancedBufferAttribute;
    const c = geometry.getAttribute('iC') as THREE.InstancedBufferAttribute;
    const A = a.array as Float32Array;
    const B = b.array as Float32Array;
    const C = c.array as Float32Array;
    for (let i = 0; i < count; i++) {
      const star = pick(i);
      const r = star * STAR_RECORD_FLOATS;
      const o = (off + i) * 4;
      A[o] = slot; A[o + 1] = star; A[o + 2] = recs[r]; A[o + 3] = keyHash;
      B[o] = recs[r + 1]; B[o + 1] = recs[r + 2]; B[o + 2] = recs[r + 3]; B[o + 3] = recs[r + 4];
      C[o] = recs[r + 5]; C[o + 1] = recs[r + 6]; C[o + 2] = recs[r + 7]; C[o + 3] = recs[r + 8];
    }
    for (const attr of [a, b, c]) {
      attr.addUpdateRange(off * 4, count * 4);
      attr.needsUpdate = true;
    }
  }

  private writeCometTail(l: LiveShell): void {
    const s = l.shell;
    const attrs = ['iA', 'iB', 'iC'].map((n) => this.trailGeometry.getAttribute(n) as THREE.InstancedBufferAttribute);
    const [A, B, C] = attrs.map((x) => x.array as Float32Array);
    for (let j = 0; j < l.trails; j++) {
      const o = (l.trailOff + j) * 4;
      A[o] = l.slot; A[o + 1] = j; A[o + 2] = STAR_ROLE.cometTail; A[o + 3] = s.keyHash;
      B[o] = s.launchV0[0]; B[o + 1] = s.launchV0[1]; B[o + 2] = s.launchV0[2]; B[o + 3] = 0;
      C[o] = j; C[o + 1] = 0; C[o + 2] = 0; C[o + 3] = 1;
    }
    for (const attr of attrs) {
      attr.addUpdateRange(l.trailOff * 4, l.trails * 4);
      attr.needsUpdate = true;
    }
  }

  private writeTableRow(l: LiveShell): void {
    const s = l.shell;
    const profile = FIREWORK_FAMILY_PROFILES[s.family];
    const o = l.slot * SHELL_TABLE_WIDTH * 4;
    const d = this.shellData;
    const comet = s.family === 'comet';
    const base = comet ? s.originM : s.burstM;
    d[o] = base[0]; d[o + 1] = base[1]; d[o + 2] = base[2];
    d[o + 3] = (l.t - (comet ? s.launchMs : s.emitMs)) / 1000;
    d[o + 4] = s.kStar; d[o + 5] = s.nominalLifeS; d[o + 6] = s.familyCode; d[o + 7] = s.keyHash;
    d[o + 8] = s.rgb[0]; d[o + 9] = s.rgb[1]; d[o + 10] = s.rgb[2];
    d[o + 11] = profile.starSizeM * Math.sqrt(s.caliberMm / 75);
    d[o + 12] = s.kShell; d[o + 13] = comet ? 0.05 : profile.trailStretchS; d[o + 14] = (s.burstMs - s.launchMs) / 1000; d[o + 15] = 0;
  }

  private clearTableRow(slot: number): void {
    const o = slot * SHELL_TABLE_WIDTH * 4;
    this.shellData.fill(0, o, o + SHELL_TABLE_WIDTH * 4);
    this.shellData[o + 7] = -1;
  }

  /** Head (rising shell) or halo (sky flash) for one live shell; returns false when it shows neither. */
  private writeHead(index: number, l: LiveShell): boolean {
    const s = l.shell;
    const A = (this.headGeometry.getAttribute('iA') as THREE.InstancedBufferAttribute).array as Float32Array;
    const B = (this.headGeometry.getAttribute('iB') as THREE.InstancedBufferAttribute).array as Float32Array;
    const C = (this.headGeometry.getAttribute('iC') as THREE.InstancedBufferAttribute).array as Float32Array;
    const o = index * 4;
    const scale = Math.sqrt(s.caliberMm / 75);
    if (s.hasHead && l.t >= s.launchMs && l.t < s.emitMs) {
      const tau = (l.t - s.launchMs) / 1000;
      const p = dragPosition(s.originM, s.launchV0, s.kShell, tau);
      const v = dragVelocity(s.launchV0, s.kShell, tau);
      const comet = s.family === 'comet';
      const remain = (s.emitMs - l.t) / 1000;
      A[o] = p[0]; A[o + 1] = p[1]; A[o + 2] = p[2]; A[o + 3] = (comet ? 2.2 : 0.9) * scale;
      if (comet) { B[o] = 0.3 + 0.7 * s.rgb[0]; B[o + 1] = 0.3 + 0.7 * s.rgb[1]; B[o + 2] = 0.3 + 0.7 * s.rgb[2]; }
      else { B[o] = 1; B[o + 1] = 0.75; B[o + 2] = 0.45; }
      B[o + 3] = (comet ? 1 : 0.85) * Math.min(1, remain / 0.15 + 0.2);
      C[o] = v[0]; C[o + 1] = v[1]; C[o + 2] = v[2]; C[o + 3] = 0;
      return true;
    }
    const age = (l.t - s.emitMs) / 1000;
    if (age >= 0 && age < SKY_FLASH_WINDOW_S && s.family !== 'comet') {
      const p = s.burstM;
      A[o] = p[0]; A[o + 1] = p[1]; A[o + 2] = p[2]; A[o + 3] = s.sizeM * (s.family === 'mine' ? 0.45 : 0.9);
      B[o] = 0.5 + 0.5 * s.rgb[0]; B[o + 1] = 0.5 + 0.5 * s.rgb[1]; B[o + 2] = 0.5 + 0.5 * s.rgb[2];
      B[o + 3] = Math.min(1, s.flashL * 2.2) * Math.exp(-age / SKY_FLASH_TAU_S);
      C[o] = 0; C[o + 1] = 0; C[o + 2] = 0; C[o + 3] = 1;
      return true;
    }
    return false;
  }

  /**
   * Raw linear sky flash of one shell at program time `t` (before the 0.5 room weight and master), PLUS the `M1`
   * star-ignition term: `stars` stars ramping `0 → 1` over the 50 ms ignition window (crossette children again at
   * the split), each worth `STAR_FRAME_LUMA` of frame-average linear light, so the room flash governor sees dense
   * star ignitions and can limit them (the shader scales the ignition ramp by the governed gain).
   */
  private static flash(s: CompiledShell, t: number, out: { r: number; g: number; b: number }, stars: number): void {
    const age = (t - s.emitMs) / 1000;
    if (!(age >= 0 && age < SKY_FLASH_WINDOW_S)) return;
    const e = s.flashL * Math.exp(-age / SKY_FLASH_TAU_S);
    out.r += (0.5 + 0.5 * s.rgb[0]) * e;
    out.g += (0.5 + 0.5 * s.rgb[1]) * e;
    out.b += (0.5 + 0.5 * s.rgb[2]) * e;
    if (stars > 0) FireworkSystem.ignition(s, age, stars, out);
  }

  /** `M1`: linear-RGB light of `stars` igniting stars at shell age `age` (s); 0 outside the ignition ramps. */
  static ignition(s: CompiledShell, age: number, stars: number, out: { r: number; g: number; b: number }): void {
    let ramp = age >= 0 && age < STAR_IGNITION_S ? age / STAR_IGNITION_S : 0;
    if (s.family === 'crossette') {
      // Parents (≈ 1/5 of the stars) ignite at the break; the children (≈ 4/5) ignite again at the split.
      const child = age - CROSSETTE_SPLIT_S;
      ramp = ramp * 0.2 + (child >= 0 && child < STAR_IGNITION_S ? (child / STAR_IGNITION_S) * 0.8 : 0);
    }
    if (ramp <= 0) return;
    const k = stars * STAR_FRAME_LUMA * ramp;
    out.r += IGNITION_RGB[0] * k;
    out.g += IGNITION_RGB[1] * k;
    out.b += IGNITION_RGB[2] * k;
  }

  evaluate(frame: SpectacleFrame, out: SpectacleFlashRequest): void {
    this.master = frame.master;
    this.blackedOut = frame.blackedOut;
    this.xr = frame.xr;
    this.xrLevel = frame.xrLevel;
    this.schedule = frame.schedule ?? null;
    const cap = tierStarCap(frame.tier);
    if (cap !== this.tierCap) {
      this.tierCap = cap;
      this.tier = frame.tier;
      this.recompile();
    }
    const live = this.allocate(this.collect(frame));
    this.live = live;
    const flash = { r: 0, g: 0, b: 0 };
    let starEnd = 0;
    let trailEnd = 0;
    let heads = 0;
    const slots: number[] = [];
    for (const l of live) {
      this.writeInstances(l);
      this.writeTableRow(l);
      slots.push(l.slot);
      if (l.stars > 0) starEnd = Math.max(starEnd, l.starOff + l.stars);
      if (l.trails > 0) trailEnd = Math.max(trailEnd, l.trailOff + l.trails);
      if (heads < FIREWORK_POOLS.heads && (!l.primary || l.shell.headSlot >= 0) && this.writeHead(heads, l)) heads++;
      FireworkSystem.flash(l.shell, l.t, flash, l.stars);
    }
    // Rows of shells that left the sky are invalidated so stale instances can never match a key again.
    const now = new Set(slots);
    for (const slot of this.prevSlots) if (!now.has(slot)) this.clearTableRow(slot);
    this.prevSlots = slots;
    this.shellTable.needsUpdate = true;
    this.headCount = heads;
    if (heads > 0) for (const n of ['iA', 'iB', 'iC']) {
      const attr = this.headGeometry.getAttribute(n) as THREE.InstancedBufferAttribute;
      attr.clearUpdateRanges();
      attr.addUpdateRange(0, heads * 4);
      attr.needsUpdate = true;
    }
    this.starGeometry.instanceCount = starEnd;
    this.trailGeometry.instanceCount = trailEnd;
    this.headGeometry.instanceCount = heads;
    const any = live.length > 0;
    this.active = any;
    if (this.xr) this.fillXrPool();
    this.starMesh.visible = any && !this.xr && starEnd > 0;
    this.trailMesh.visible = any && !this.xr && trailEnd > 0;
    this.headMesh.visible = any && !this.xr && heads > 0;
    this.xrMesh.visible = any && this.xr && this.xrLevel !== 'suppressed' && this.xrGeometry.instanceCount > 0;
    out.r = flash.r * this.master;
    out.g = flash.g * this.master;
    out.b = flash.b * this.master;
  }

  /** XR-lite: a deterministic every-Nth subset of the live star instances in ONE draw (`<= 512` / `256` quads). */
  private fillXrPool(): void {
    const cap = fireworkXrQuadCap(this.xrLevel);
    let total = 0;
    for (const l of this.live) total += l.stars;
    const stride = Math.max(1, Math.ceil(total / Math.max(1, cap)));
    const src = ['iA', 'iB', 'iC'].map((n) => (this.starGeometry.getAttribute(n) as THREE.InstancedBufferAttribute).array as Float32Array);
    const dstAttrs = ['iA', 'iB', 'iC'].map((n) => this.xrGeometry.getAttribute(n) as THREE.InstancedBufferAttribute);
    const dst = dstAttrs.map((a) => a.array as Float32Array);
    let k = 0;
    let g = 0;
    for (const l of this.live) {
      for (let i = 0; i < l.stars && k < cap; i++, g++) {
        if (g % stride !== 0) continue;
        const from = (l.starOff + i) * 4;
        for (let a = 0; a < 3; a++) dst[a].set(src[a].subarray(from, from + 4), k * 4);
        k++;
      }
    }
    for (const attr of dstAttrs) attr.needsUpdate = true;
    this.xrGeometry.instanceCount = k;
  }

  sampleRaw(showMs: number, out: SpectacleFlashRequest): void {
    out.r = out.g = out.b = 0;
    const s = this.schedule;
    if (!s) return;
    for (const p of resolveActivePrograms(showMs, s.timeline, s.cues, s.programs)) {
      const prog = this.compiled.get(p.programId);
      if (prog) for (const shell of liveShellsAt(prog, p.programMs, this.scratchLive)) FireworkSystem.flash(shell, p.programMs, out, Math.max(0, shell.stars));
    }
  }

  /**
   * `M1`: the 0–50 ms star ignition ramp follows the governed room gain `g` directly (`uIgnGain = m · g`); the
   * visibility floor (`uGain = m · max(0.4, g)`) only applies after ignition (the shader blends towards it over
   * 200 ms). Every gain is exactly 0 on blackout or when the spectacle master is `<= 0.001`.
   */
  applyGain(gain: number): void {
    const g = Math.max(0, Math.min(1, Number.isFinite(gain) ? gain : 0));
    const raw = Number.isFinite(this.master) ? this.master : 0;
    const m = this.blackedOut || raw <= 0.001 ? 0 : Math.min(1, raw);
    const starGain = m * Math.max(STAR_MIN_VISIBLE, g);
    const ignGain = m * g;
    for (const mat of [this.starMaterial, this.trailMaterial]) {
      (mat.uniforms.uGain as THREE.IUniform<number>).value = starGain;
      (mat.uniforms.uIgnGain as THREE.IUniform<number>).value = ignGain;
    }
    (this.headMaterial.uniforms.uStarGain as THREE.IUniform<number>).value = starGain;
    (this.headMaterial.uniforms.uHaloGain as THREE.IUniform<number>).value = m * g;
  }

  /**
   * `M1` diagnostics: the frame-average linear-RGB light the star + trail pools emit this frame, mirroring the
   * shader's gain logic (ignition ramp × `uIgnGain`, post-ignition envelope × the floor blend). Brocade glitter is
   * taken at its mean. Used by the composite flash-rate receipt.
   */
  sampleStarEmission(out: { r: number; g: number; b: number }): void {
    out.r = out.g = out.b = 0;
    const ign = (this.starMaterial.uniforms.uIgnGain as THREE.IUniform<number>).value;
    const post = (this.starMaterial.uniforms.uGain as THREE.IUniform<number>).value;
    if (!this.starMesh.visible && !this.xrMesh.visible) return;
    for (const l of this.live) {
      const s = l.shell;
      if (l.stars <= 0) continue;
      const tau = (l.t - s.emitMs) / 1000;
      const life = s.nominalLifeS;
      if (tau < 0 || tau >= life) continue;
      const fadeStart = s.family === 'willow' ? 0.45 : 0.7;
      const f = Math.min(1, Math.max(0, (tau / life - fadeStart) / (1 - fadeStart)));
      const env = Math.min(1, tau / STAR_IGNITION_S) * (1 - f * f * (3 - 2 * f));
      const blend = Math.min(1, Math.max(0, (tau - STAR_IGNITION_S) / 0.2));
      const gain = ign + (post - ign) * blend;
      const mix = Math.min(1, Math.max(0, tau / 0.25));
      const k = l.stars * STAR_FRAME_LUMA * env * gain;
      out.r += (IGNITION_RGB[0] + (s.rgb[0] - IGNITION_RGB[0]) * mix) * k;
      out.g += (IGNITION_RGB[1] + (s.rgb[1] - IGNITION_RGB[1]) * mix) * k;
      out.b += (IGNITION_RGB[2] + (s.rgb[2] - IGNITION_RGB[2]) * mix) * k;
    }
  }

  zeroEmission(): void {
    this.blackedOut = true;
    for (const mat of [this.starMaterial, this.trailMaterial]) {
      (mat.uniforms.uGain as THREE.IUniform<number>).value = 0;
      (mat.uniforms.uIgnGain as THREE.IUniform<number>).value = 0;
    }
    (this.headMaterial.uniforms.uStarGain as THREE.IUniform<number>).value = 0;
    (this.headMaterial.uniforms.uHaloGain as THREE.IUniform<number>).value = 0;
    this.starMesh.visible = false;
    this.trailMesh.visible = false;
    this.headMesh.visible = false;
    this.xrMesh.visible = false;
    this.active = false;
  }

  setSchedule(schedule: SpectacleScheduleView | null): void {
    this.schedule = schedule;
  }

  setXrLevel(level: SpectacleXrLevel): void {
    this.xrLevel = level;
  }

  getCost(level: SpectacleXrLevel): SpectacleCost {
    if (this.compiled.size === 0 && this.racks.size === 0) return { drawCalls: 0, triangles: 0 };
    return fireworkPoolCost(this.xr ? level : 'desktop');
  }

  /** Diagnostics: compiled / live counts and the compile warnings. */
  getInfo(): {
    programs: number; shells: number; liveShells: number; liveStars: number; liveTrails: number; heads: number;
    active: boolean; peakStars: number; warnings: string[];
  } {
    let shells = 0;
    let peakStars = 0;
    const warnings: string[] = [];
    for (const p of this.compiled.values()) {
      shells += p.shells.length;
      peakStars = Math.max(peakStars, p.peakStars);
      warnings.push(...p.warnings);
    }
    let liveStars = 0;
    let liveTrails = 0;
    for (const l of this.live) { liveStars += l.stars; liveTrails += l.trails; }
    return {
      programs: this.compiled.size, shells, liveShells: this.live.length, liveStars, liveTrails, heads: this.headCount,
      active: this.active, peakStars, warnings,
    };
  }

  /**
   * Canonical snapshot of everything the GPU can see this frame (live placements, their shell-table rows and instance
   * ranges, heads, visibility) — identical for a direct seek and a linear playthrough.
   */
  snapshotLive(): unknown {
    const slice = (g: THREE.InstancedBufferGeometry, off: number, count: number) =>
      ['iA', 'iB', 'iC'].map((n) => Array.from(((g.getAttribute(n) as THREE.InstancedBufferAttribute).array as Float32Array).subarray(off * 4, (off + count) * 4)));
    return {
      live: this.live.map((l) => ({
        key: l.shell.key, t: l.t, slot: l.slot, starOff: l.starOff, stars: l.stars, trailOff: l.trailOff, trails: l.trails,
        row: Array.from(this.shellData.subarray(l.slot * 16, l.slot * 16 + 16)),
        starData: l.stars ? slice(this.starGeometry, l.starOff, l.stars) : [],
        trailData: l.trails ? slice(this.trailGeometry, l.trailOff, l.trails) : [],
      })),
      heads: slice(this.headGeometry, 0, this.headCount),
      counts: [this.starGeometry.instanceCount, this.trailGeometry.instanceCount, this.headGeometry.instanceCount],
      visible: [this.starMesh.visible, this.trailMesh.visible, this.headMesh.visible],
    };
  }

  /** Burst point of a live shell for tests (`null` when not live). */
  getLiveShell(key: string): { slot: number; burstM: Vec3; t: number; stars: number; starOff: number } | null {
    const l = this.live.find((x) => x.shell.key === key);
    return l ? { slot: l.slot, burstM: l.shell.burstM, t: l.t, stars: l.stars, starOff: l.starOff } : null;
  }

  reset(): void {
    this.starOwners = [];
    this.trailOwners = [];
    for (const slot of this.prevSlots) this.clearTableRow(slot);
    this.prevSlots = [];
    this.live = [];
    this.headCount = 0;
    this.shellTable.needsUpdate = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.group.removeFromParent();
    for (const g of [this.starGeometry, this.trailGeometry, this.headGeometry, this.xrGeometry]) g.dispose();
    for (const m of [this.starMaterial, this.trailMaterial, this.headMaterial]) m.dispose();
    this.shellTable.dispose();
  }
}

export function createFireworkSystem(): FireworkSystem {
  return new FireworkSystem();
}

export default createFireworkSystem;
