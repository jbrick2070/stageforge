import * as THREE from 'three';
import { withExportRole } from './exportRole';
import { DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL } from './shaders';
import {
  hasShaderHook,
  registerShaderHook,
  replaceAnchorOnce,
  unregisterShaderHook,
  type ShaderHookDescriptor,
} from './shaderHookRegistry';

/**
 * 4x2 Linear RGB LED Screen Illumination Zones, Receiver Material Hooks, and Perimeter Skirt.
 *
 * - 8 vec3 linear RGB zones = 96 raw bytes (`Float32Array(24)`).
 * - Deterministic CPU procedural evaluator synced with `LED_WALL_FRAG` modes 0..6.
 * - Throttled <=30 Hz 8x4 media proxy sampler decoding sRGB -> linear BEFORE zone averaging
 *   (documented coarse illumination approximation with CORS/tainted-canvas/pause/seek/disposal guards).
 * - Independent `ShaderHookRegistry` hook on `stageDeck` & receiver materials (NEVER piggybacked on `wetDeck`,
 *   so it works cleanly even when `deckSheen` supplies an explicit `roughnessMap`).
 * - Instant hard blackout: zeroes all 8 zones and perimeter skirt on the very next frame.
 */

export const LED_ZONE_COLS = 4;
export const LED_ZONE_ROWS = 2;
export const LED_ZONE_COUNT = LED_ZONE_COLS * LED_ZONE_ROWS; // 8
export const LED_ZONE_RAW_BYTES = LED_ZONE_COUNT * 3 * 4; // 96 B
export const LED_MEDIA_SAMPLE_INTERVAL_MS = 1000 / 30;

export interface LedZoneProceduralInputs {
  readonly mode: number;
  readonly brightness: number;
  readonly time: number;
  readonly speed: number;
  readonly phaseOffset: number;
  readonly colorA: THREE.Color;
  readonly colorB: THREE.Color;
  readonly bass: number;
  readonly mid: number;
  readonly high: number;
  readonly beatPulse: number;
  readonly blackout: boolean;
}

export interface LedScreenProxyGeometry {
  readonly center: THREE.Vector3;
  readonly right: THREE.Vector3;
  readonly up: THREE.Vector3;
  readonly normal: THREE.Vector3;
  halfWidth: number;
  halfHeight: number;
}

export interface LedZoneSpillRecord {
  /** Packed 96-byte linear RGB zone array (col-major per row, row 0 = bottom, row 1 = top). */
  readonly rawZones: Float32Array;
  /** Persistent vec3 views bound directly to receiver uniforms (zero per-frame allocs). */
  readonly zonesVec3: readonly THREE.Vector3[];
  readonly proxy: LedScreenProxyGeometry;
  gain: number;
  timestampMs: number;
  valid: boolean;
  source: 'procedural' | 'media-proxy' | 'blackout' | 'fallback';
}

export function createLedZoneSpillRecord(): LedZoneSpillRecord {
  const rawZones = new Float32Array(LED_ZONE_COUNT * 3);
  const zonesVec3: THREE.Vector3[] = [];
  for (let i = 0; i < LED_ZONE_COUNT; i++) zonesVec3.push(new THREE.Vector3(0, 0, 0));
  return {
    rawZones,
    zonesVec3,
    proxy: {
      center: new THREE.Vector3(0, 5.2, -5.5),
      right: new THREE.Vector3(1, 0, 0),
      up: new THREE.Vector3(0, 1, 0),
      normal: new THREE.Vector3(0, 0, 1),
      halfWidth: 8,
      halfHeight: 3.8,
    },
    gain: 0,
    timestampMs: 0,
    valid: false,
    source: 'blackout',
  };
}

export function clearLedZoneSpill(record: LedZoneSpillRecord): void {
  record.rawZones.fill(0);
  for (let i = 0; i < LED_ZONE_COUNT; i++) record.zonesVec3[i].set(0, 0, 0);
  record.gain = 0;
  record.source = 'blackout';
}

export function srgbChannelToLinear(c: number): number {
  const v = c <= 0 ? 0 : c >= 1 ? 1 : c;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

/**
 * Deterministic CPU integrator evaluating 2x2 representative sub-samples per zone in linear RGB
 * across procedural LED modes 0..6 (aligned with `LED_WALL_FRAG`).
 */
export function evaluateProceduralLedZones(
  record: LedZoneSpillRecord,
  input: LedZoneProceduralInputs,
  timestampMs = 0,
): void {
  if (input.blackout || !Number.isFinite(input.brightness) || input.brightness <= 0.001) {
    clearLedZoneSpill(record);
    record.timestampMs = timestampMs;
    record.valid = true;
    return;
  }

  const b = Math.min(2.2, Math.max(0, input.brightness)) * 0.78;
  const t = input.time * (0.4 + input.speed * 2.2) + input.phaseOffset;
  const ar = input.colorA.r, ag = input.colorA.g, ab = input.colorA.b;
  const br = input.colorB.r, bg = input.colorB.g, bb = input.colorB.b;
  const mode = Math.round(input.mode);

  for (let row = 0; row < LED_ZONE_ROWS; row++) {
    for (let col = 0; col < LED_ZONE_COLS; col++) {
      let accR = 0, accG = 0, accB = 0;
      for (let sy = 0; sy < 2; sy++) {
        for (let sx = 0; sx < 2; sx++) {
          const u = (col + (sx + 0.5) * 0.5) / LED_ZONE_COLS;
          const v = (row + (sy + 0.5) * 0.5) / LED_ZONE_ROWS;
          let mixAB = u;
          let amp = 0.55;

          if (mode === 0) {
            // Tunnel portals: use a soft fill under the moving radial energy.
            const dist = Math.hypot((u - 0.5) * 1.8, (v - 0.5) * 1.9);
            const gate = 0.5 + 0.5 * Math.sin(dist * 9.0 - t * 2.4);
            mixAB = Math.min(1, Math.max(0, dist * 0.9));
            amp = (0.42 + 0.46 * gate) * (0.85 + 0.30 * input.beatPulse);
          } else if (mode === 1) {
            // Cyber grid & horizon sun
            mixAB = v < 0.44 ? Math.min(1, (0.44 - v) * 2.2) : 1 - Math.min(1, v * 1.1);
            amp = v < 0.44 ? (0.45 + 0.55 * input.bass) : (0.55 + 0.45 * input.beatPulse);
          } else if (mode === 2) {
            // Audio spectrum bars
            const sym = Math.abs(u - 0.5) * 2;
            const barH = Math.min(0.96, Math.max(0.08,
              (input.bass * (1 - sym) + input.high * sym) * 0.85 + input.mid * 0.35 + input.beatPulse * 0.22));
            const distY = Math.abs(v - 0.5) * 2;
            mixAB = distY;
            amp = distY <= barH ? 0.95 : 0.14;
          } else if (mode === 3) {
            // Liquid plasma
            const px = (u - 0.5) * 3.2;
            const py = (v - 0.5) * 2.2;
            const f = 0.5 + 0.5 * Math.sin((Math.sin(px * 2.1 + t) + Math.sin(py * 2.4 - t * 1.3)) * 1.6);
            mixAB = f;
            amp = (0.5 + 0.5 * f * f) * (0.8 + 0.6 * input.bass);
          } else if (mode === 4) {
            // Strobe bars & chevrons
            const chev = Math.abs(u - 0.5) * 6 - v * 2.2 + t * 0.85;
            const band = Math.pow(0.5 + 0.5 * Math.sin(chev * Math.PI * 2), 2.5);
            mixAB = ((chev * 0.5) % 1 + 1) % 1 > 0.5 ? 1 : 0;
            amp = 0.25 + 0.85 * band;
          } else if (mode === 5) {
            // Mandala
            const r = Math.hypot(u - 0.5, v - 0.5) * 1.8;
            mixAB = 0.5 + 0.5 * Math.sin(r * 5 - t * 2);
            amp = Math.max(0.15, (1 - r * 0.55) * (0.7 + 0.6 * input.mid + 0.35 * input.beatPulse));
          } else {
            // Tour text is a low background with a small area of bright lettering.
            mixAB = u;
            amp = 0.11 + 0.05 * input.bass + 0.06 * input.beatPulse;
          }

          accR += (ar + (br - ar) * mixAB) * amp * b;
          accG += (ag + (bg - ag) * mixAB) * amp * b;
          accB += (ab + (bb - ab) * mixAB) * amp * b;
        }
      }
      const idx = row * LED_ZONE_COLS + col;
      const r = accR * 0.25;
      const g = accG * 0.25;
      const bl = accB * 0.25;
      record.rawZones[idx * 3] = r;
      record.rawZones[idx * 3 + 1] = g;
      record.rawZones[idx * 3 + 2] = bl;
      record.zonesVec3[idx].set(r, g, bl);
    }
  }

  record.gain = Math.min(1.5, Math.max(0, input.brightness));
  record.timestampMs = timestampMs;
  record.valid = true;
  record.source = 'procedural';
}

/**
 * Aggregate an RGBA8 8x4 image buffer into 4x2 linear RGB zones by decoding sRGB -> linear
 * per sample BEFORE averaging (eliminating sRGB-space checkerboard bias).
 * Exposed purely for unit tests and canvas readback.
 */
export function aggregateRgba8x4ToLinearZones(
  rgba8x4: Uint8Array | Uint8ClampedArray,
  brightnessScale: number,
  outRecord: LedZoneSpillRecord,
): void {
  const scale = Math.max(0, Number.isFinite(brightnessScale) ? brightnessScale : 1) * 0.78;
  for (let row = 0; row < LED_ZONE_ROWS; row++) {
    // Canvas row 0 is top; our zone row 0 is bottom -> flip Y.
    const srcRowStart = (LED_ZONE_ROWS - 1 - row) * 2;
    for (let col = 0; col < LED_ZONE_COLS; col++) {
      const srcColStart = col * 2;
      let accR = 0, accG = 0, accB = 0;
      for (let dy = 0; dy < 2; dy++) {
        for (let dx = 0; dx < 2; dx++) {
          const off = ((srcRowStart + dy) * 8 + (srcColStart + dx)) * 4;
          accR += srgbChannelToLinear((rgba8x4[off] ?? 0) / 255);
          accG += srgbChannelToLinear((rgba8x4[off + 1] ?? 0) / 255);
          accB += srgbChannelToLinear((rgba8x4[off + 2] ?? 0) / 255);
        }
      }
      const idx = row * LED_ZONE_COLS + col;
      const r = accR * 0.25 * scale;
      const g = accG * 0.25 * scale;
      const b = accB * 0.25 * scale;
      outRecord.rawZones[idx * 3] = r;
      outRecord.rawZones[idx * 3 + 1] = g;
      outRecord.rawZones[idx * 3 + 2] = b;
      outRecord.zonesVec3[idx].set(r, g, b);
    }
  }
}

/**
 * Throttled <=30 Hz 8x4 coarse media illumination sampler with CORS/tainted-canvas,
 * pause/seek/end, and disposal guards. Keeps sampling outside critical XR submission work.
 */
export class LedMediaZoneSampler {
  private canvas: HTMLCanvasElement | null = null;
  private ctx: CanvasRenderingContext2D | null = null;
  private lastSampleMs = -Infinity;
  private tainted = false;
  private lastSource: unknown = null;
  private disposed = false;

  sampleMedia(
    source: HTMLVideoElement | HTMLImageElement | HTMLCanvasElement | null,
    nowMs: number,
    brightness: number,
    blackout: boolean,
    record: LedZoneSpillRecord,
  ): boolean {
    if (this.disposed) return false;
    if (blackout || brightness <= 0.001) {
      clearLedZoneSpill(record);
      record.timestampMs = nowMs;
      return true;
    }
    if (!source) return false;
    if (source !== this.lastSource) {
      this.lastSource = source;
      this.tainted = false;
      this.lastSampleMs = -Infinity;
    }
    if (this.tainted) {
      record.source = 'fallback';
      return false;
    }
    if (nowMs - this.lastSampleMs < LED_MEDIA_SAMPLE_INTERVAL_MS && record.valid && record.source === 'media-proxy') {
      return true;
    }
    if (typeof HTMLVideoElement !== 'undefined' && source instanceof HTMLVideoElement) {
      if (source.readyState < 2 || source.videoWidth <= 0 || source.videoHeight <= 0) {
        return record.valid;
      }
    }
    if (typeof document === 'undefined') return false;
    if (!this.canvas) {
      this.canvas = document.createElement('canvas');
      this.canvas.width = 8;
      this.canvas.height = 4;
      this.ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    }
    if (!this.ctx) return false;
    try {
      this.ctx.drawImage(source, 0, 0, 8, 4);
      const pixels = this.ctx.getImageData(0, 0, 8, 4).data;
      aggregateRgba8x4ToLinearZones(pixels, brightness, record);
      record.gain = Math.min(1.5, Math.max(0, brightness));
      record.timestampMs = nowMs;
      record.valid = true;
      record.source = 'media-proxy';
      this.lastSampleMs = nowMs;
      return true;
    } catch {
      // Cross-origin tainted media or transient decode error: latch tainted until source changes.
      this.tainted = true;
      record.source = 'fallback';
      return false;
    }
  }

  reset(): void {
    this.lastSource = null;
    this.tainted = false;
    this.lastSampleMs = -Infinity;
  }

  dispose(): void {
    this.disposed = true;
    this.ctx = null;
    this.canvas = null;
    this.lastSource = null;
  }
}

export interface LedSpillSharedUniforms {
  readonly uLedZones: { value: readonly THREE.Vector3[] };
  readonly uLedCenter: { value: THREE.Vector3 };
  readonly uLedRight: { value: THREE.Vector3 };
  readonly uLedUp: { value: THREE.Vector3 };
  readonly uLedNormal: { value: THREE.Vector3 };
  readonly uLedHalfSize: { value: THREE.Vector2 };
  readonly uLedSpillGain: { value: number };
}

export function createLedSpillSharedUniforms(record: LedZoneSpillRecord): LedSpillSharedUniforms {
  return {
    uLedZones: { value: record.zonesVec3 },
    uLedCenter: { value: record.proxy.center },
    uLedRight: { value: record.proxy.right },
    uLedUp: { value: record.proxy.up },
    uLedNormal: { value: record.proxy.normal },
    uLedHalfSize: { value: new THREE.Vector2(record.proxy.halfWidth, record.proxy.halfHeight) },
    uLedSpillGain: { value: 0 },
  };
}

export function syncLedSpillUniforms(uniforms: LedSpillSharedUniforms, record: LedZoneSpillRecord): void {
  uniforms.uLedHalfSize.value.set(record.proxy.halfWidth, record.proxy.halfHeight);
  uniforms.uLedSpillGain.value = record.source === 'blackout' ? 0 : record.gain;
}

const LED_SPILL_HOOK_ID = 'led-zone-spill-deck';
const LED_SPILL_CACHE_KEY = '|stageforge-led-zone-spill-v1';

const LED_SPILL_SAMPLE_GLSL = /* glsl */ `
uniform vec3 uLedZones[8];
uniform vec3 uLedCenter;
uniform vec3 uLedRight;
uniform vec3 uLedUp;
uniform vec3 uLedNormal;
uniform vec2 uLedHalfSize;
uniform float uLedSpillGain;
varying vec3 vLedSpillWorld;
varying vec3 vLedSpillNormal;

vec3 sampleLedZoneBilinear(vec2 uv) {
  vec2 c = clamp(uv, vec2(0.0), vec2(1.0));
  float fx = c.x * 3.0;
  float fy = c.y;
  int x0 = int(floor(fx));
  int x1 = min(3, x0 + 1);
  float tx = fract(fx);
  vec3 bot0 = x0 == 0 ? uLedZones[0] : (x0 == 1 ? uLedZones[1] : (x0 == 2 ? uLedZones[2] : uLedZones[3]));
  vec3 bot1 = x1 == 0 ? uLedZones[0] : (x1 == 1 ? uLedZones[1] : (x1 == 2 ? uLedZones[2] : uLedZones[3]));
  vec3 top0 = x0 == 0 ? uLedZones[4] : (x0 == 1 ? uLedZones[5] : (x0 == 2 ? uLedZones[6] : uLedZones[7]));
  vec3 top1 = x1 == 0 ? uLedZones[4] : (x1 == 1 ? uLedZones[5] : (x1 == 2 ? uLedZones[6] : uLedZones[7]));
  return mix(mix(bot0, bot1, tx), mix(top0, top1, tx), fy);
}
`;

/**
 * Register the independent 4x2 LED zone spill hook on a receiver MeshStandardMaterial
 * (stage deck, riser, floor) via `ShaderHookRegistry`. Works identically whether or not
 * `wetDeck` or `deckSheen` is active.
 */
export function attachLedSpillReceiverHook(
  material: THREE.MeshStandardMaterial,
  uniforms: LedSpillSharedUniforms,
): void {
  if (hasShaderHook(material, LED_SPILL_HOOK_ID)) return;
  const descriptor: ShaderHookDescriptor = {
    id: LED_SPILL_HOOK_ID,
    cacheKey: LED_SPILL_CACHE_KEY,
    order: 25,
    patch(shader) {
      shader.uniforms.uLedZones = uniforms.uLedZones;
      shader.uniforms.uLedCenter = uniforms.uLedCenter;
      shader.uniforms.uLedRight = uniforms.uLedRight;
      shader.uniforms.uLedUp = uniforms.uLedUp;
      shader.uniforms.uLedNormal = uniforms.uLedNormal;
      shader.uniforms.uLedHalfSize = uniforms.uLedHalfSize;
      shader.uniforms.uLedSpillGain = uniforms.uLedSpillGain;

      const vPars = replaceAnchorOnce(
        shader.vertexShader,
        '#include <common>',
        `#include <common>\nvarying vec3 vLedSpillWorld;\nvarying vec3 vLedSpillNormal;`,
        `${LED_SPILL_HOOK_ID}:vpars`,
      );
      if (vPars.applied) shader.vertexShader = vPars.source;

      const vPos = replaceAnchorOnce(
        shader.vertexShader,
        '#include <project_vertex>',
        `vec4 ledSpillWp = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
  ledSpillWp = instanceMatrix * ledSpillWp;
#endif
ledSpillWp = modelMatrix * ledSpillWp;
vLedSpillWorld = ledSpillWp.xyz;
vec3 ledSpillWn = objectNormal;
#ifdef USE_INSTANCING
  ledSpillWn = mat3( instanceMatrix ) * ledSpillWn;
#endif
vLedSpillNormal = normalize( mat3( modelMatrix ) * ledSpillWn );
#include <project_vertex>`,
        `${LED_SPILL_HOOK_ID}:vpos`,
      );
      if (vPos.applied) shader.vertexShader = vPos.source;

      const fPars = replaceAnchorOnce(
        shader.fragmentShader,
        '#include <common>',
        `#include <common>\n${LED_SPILL_SAMPLE_GLSL}`,
        `${LED_SPILL_HOOK_ID}:fpars`,
      );
      if (fPars.applied) shader.fragmentShader = fPars.source;

      const fOut = replaceAnchorOnce(
        shader.fragmentShader,
        '#include <opaque_fragment>',
        `if (uLedSpillGain > 0.001) {
  vec3 ledN = normalize(vLedSpillNormal);
  vec3 ledToCenter = uLedCenter - vLedSpillWorld;
  float ledDist = max(length(ledToCenter), 0.35);
  vec3 ledDir = ledToCenter / ledDist;
  // Coarse diffuse horizontal/vertical bounce onto deck/risers.
  float ledFront = smoothstep(-0.15, 0.45, dot(-ledDir, uLedNormal));
  float ledWrap = smoothstep(-0.2, 0.9, dot(ledN, ledDir));
  float ledAtten = 1.0 / (1.0 + 0.045 * ledDist * ledDist);
  vec3 localOnWall = vLedSpillWorld - uLedCenter;
  float uDiffuse = clamp(dot(localOnWall, uLedRight) / max(uLedHalfSize.x * 2.0, 0.5) + 0.5, 0.0, 1.0);
  float vDiffuse = clamp(dot(localOnWall, uLedUp) / max(uLedHalfSize.y * 2.0, 0.5) + 0.5, 0.0, 1.0);
  vec3 ledBounce = sampleLedZoneBilinear(vec2(uDiffuse, vDiffuse)) * ledFront * ledWrap * ledAtten * 0.42;

  // Per-eye specular reflection proxy intersected against the finite LED plane.
  vec3 ledView = normalize(cameraPosition - vLedSpillWorld);
  vec3 ledRefl = reflect(-ledView, ledN);
  float ledDenom = dot(ledRefl, uLedNormal);
  vec3 ledSpec = vec3(0.0);
  if (ledDenom < -0.02) {
    float tHit = dot(uLedCenter - vLedSpillWorld, uLedNormal) / ledDenom;
    if (tHit > 0.05 && tHit < 45.0) {
      vec3 hitDelta = (vLedSpillWorld + ledRefl * tHit) - uLedCenter;
      float hx = dot(hitDelta, uLedRight) / max(uLedHalfSize.x, 0.25);
      float hy = dot(hitDelta, uLedUp) / max(uLedHalfSize.y, 0.25);
      float edgeMargin = 1.0 - smoothstep(0.85, 1.45, max(abs(hx), abs(hy)));
      if (edgeMargin > 0.001) {
        float alphaR = clamp(roughnessFactor * roughnessFactor, 0.02, 1.0);
        float effRadius = min(uLedHalfSize.x, uLedHalfSize.y) * 0.45;
        float alphaPrime = clamp(alphaR + effRadius / max(2.0 * tHit, 0.5), 0.02, 1.0);
        float mrpEnergy = (alphaR / alphaPrime) * (alphaR / alphaPrime);
        float ndv = max(dot(ledN, ledView), 0.0);
        float fresnel = 0.04 + 0.96 * pow(1.0 - ndv, 4.0);
        vec3 reflCol = sampleLedZoneBilinear(vec2(hx * 0.5 + 0.5, hy * 0.5 + 0.5));
        ledSpec = reflCol * edgeMargin * fresnel * (0.28 + 0.95 * mrpEnergy) / (1.0 + 0.015 * tHit * tHit);
      }
    }
  }
  outgoingLight += (ledBounce + ledSpec) * uLedSpillGain;
}
#include <opaque_fragment>`,
        `${LED_SPILL_HOOK_ID}:fout`,
      );
      if (fOut.applied) shader.fragmentShader = fOut.source;
    },
  };
  registerShaderHook(material, descriptor);
}

export function detachLedSpillReceiverHook(material: THREE.MeshStandardMaterial): void {
  unregisterShaderHook(material, LED_SPILL_HOOK_ID);
}

const LED_SKIRT_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  attribute float aEdgeDist;
  varying vec2 vBorderUv;
  varying float vEdgeDist;
  varying vec3 vWorld;
  void main() {
    vBorderUv = uv;
    vEdgeDist = aEdgeDist;
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorld = wp.xyz;
    vec4 mvPosition = viewMatrix * wp;
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

const LED_SKIRT_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform vec3 uLedZones[8];
  uniform float uLedSpillGain;
  varying vec2 vBorderUv;
  varying float vEdgeDist;
  varying vec3 vWorld;

  vec3 sampleBorderZone(vec2 uv) {
    vec2 c = clamp(uv, vec2(0.0), vec2(1.0));
    float fx = c.x * 3.0;
    int x0 = int(floor(fx));
    int x1 = min(3, x0 + 1);
    float tx = fract(fx);
    vec3 bot0 = x0 == 0 ? uLedZones[0] : (x0 == 1 ? uLedZones[1] : (x0 == 2 ? uLedZones[2] : uLedZones[3]));
    vec3 bot1 = x1 == 0 ? uLedZones[0] : (x1 == 1 ? uLedZones[1] : (x1 == 2 ? uLedZones[2] : uLedZones[3]));
    vec3 top0 = x0 == 0 ? uLedZones[4] : (x0 == 1 ? uLedZones[5] : (x0 == 2 ? uLedZones[6] : uLedZones[7]));
    vec3 top1 = x1 == 0 ? uLedZones[4] : (x1 == 1 ? uLedZones[5] : (x1 == 2 ? uLedZones[6] : uLedZones[7]));
    return mix(mix(bot0, bot1, tx), mix(top0, top1, tx), c.y);
  }

  void main() {
    #include <clipping_planes_fragment>
    if (uLedSpillGain <= 0.001) discard;
    float decay = exp(-3.2 * vEdgeDist) * (1.0 - smoothstep(0.78, 1.0, vEdgeDist));
    float nearEye = smoothstep(0.45, 1.25, length(cameraPosition - vWorld));
    vec3 col = sampleBorderZone(vBorderUv);
    float power = max(col.r, max(col.g, col.b));
    if (power <= 0.001) discard;
    float alpha = clamp(decay * 0.34 * uLedSpillGain * nearEye, 0.0, 0.72);
    gl_FragColor = vec4(col, alpha);
    ${DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL}
  }
`;

/**
 * Build a bounded feathered world-space perimeter glow skirt (0.8-1.4 m width, exp(-3.2 * d) decay)
 * around an LED screen frame. Emissive approximation to bloom; zero on blackout.
 */
export function createLedPerimeterSkirt(
  width: number,
  height: number,
  uniforms: LedSpillSharedUniforms,
  skirtWidthM = 1.05,
): THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> {
  const hw = Math.max(0.5, width * 0.5);
  const hh = Math.max(0.5, height * 0.5);
  const s = Math.max(0.8, Math.min(1.4, skirtWidthM));

  // Ring of 4 quads (inner frame perimeter -> outer feathered skirt).
  const positions = new Float32Array([
    // Inner 4 corners (0..3)
    -hw, -hh, 0,
     hw, -hh, 0,
     hw,  hh, 0,
    -hw,  hh, 0,
    // Outer 4 corners (4..7)
    -(hw + s), -(hh + s), -0.02,
      hw + s,  -(hh + s), -0.02,
      hw + s,    hh + s,  -0.02,
    -(hw + s),   hh + s,  -0.02,
  ]);
  const uvs = new Float32Array([
    0, 0, 1, 0, 1, 1, 0, 1,
    0, 0, 1, 0, 1, 1, 0, 1,
  ]);
  const edgeDists = new Float32Array([0, 0, 0, 0, 1, 1, 1, 1]);
  const indices = [
    0, 1, 5, 0, 5, 4,
    1, 2, 6, 1, 6, 5,
    2, 3, 7, 2, 7, 6,
    3, 0, 4, 3, 4, 7,
  ];
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setAttribute('aEdgeDist', new THREE.BufferAttribute(edgeDists, 1));
  geo.setIndex(indices);
  geo.computeBoundingSphere();

  const mat = new THREE.ShaderMaterial({
    clipping: true,
    vertexShader: LED_SKIRT_VERT,
    fragmentShader: LED_SKIRT_FRAG,
    uniforms: {
      uLedZones: uniforms.uLedZones,
      uLedSpillGain: uniforms.uLedSpillGain,
    },
    transparent: true,
    depthTest: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    toneMapped: true,
  });

  const mesh = withExportRole(new THREE.Mesh(geo, mat), 'preview');
  mesh.name = 'LED perimeter skirt';
  mesh.renderOrder = 22;
  return mesh;
}
