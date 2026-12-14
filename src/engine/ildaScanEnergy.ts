import { withExportRole } from './exportRole';
import * as THREE from 'three';
import { DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL } from './shaders';
import { ILDA_MAX_POINTS_PER_FRAME, normalizeIldaCoord, type IldaClip, type IldaFrameSlice } from '../data/ilda';
import { LASER_APERTURE_Z_M, LASER_BEAM_LENGTH_M } from '../data/laserAim';
import type { RenderTier } from './hardwareMaterials';
import type { IldaRenderMode } from './ildaRenderer';

export const ILDA_SCAN_ENERGY_TRIANGLES_LOW = 4_000;
export const ILDA_SCAN_ENERGY_TRIANGLES_HIGH = 16_000;
export const ILDA_SCAN_ENERGY_BYTES_PER_SEGMENT = 6 * 10 * Float32Array.BYTES_PER_ELEMENT;
export const ILDA_SCAN_ENERGY_MAX_BYTES_LOW = 512 * 1024;
export const ILDA_SCAN_ENERGY_MAX_BYTES_HIGH = 2 * 1024 * 1024;
export const ILDA_SCAN_ENERGY_NEAR_FADE_START_M = 0.30;
export const ILDA_SCAN_ENERGY_NEAR_FADE_END_M = 1.0;
export const ILDA_SCAN_ENERGY_NEAR_PLANE_FULL_M = 0.42;

export interface IldaScanEnergyBudget {
  readonly tier: RenderTier;
  readonly projectorCount: number;
  readonly globalTriangleCap: number;
  readonly globalSegmentCap: number;
  readonly segmentsPerProjector: number;
  readonly allocatedSegments: number;
  readonly allocatedTriangles: number;
  readonly extraBufferBytes: number;
}

export function ildaScanEnergyBudget(tier: RenderTier, projectorCount: number): IldaScanEnergyBudget {
  const count = Math.max(0, Math.floor(Number.isFinite(projectorCount) ? projectorCount : 0));
  const globalTriangleCap = tier === 'low' ? ILDA_SCAN_ENERGY_TRIANGLES_LOW : ILDA_SCAN_ENERGY_TRIANGLES_HIGH;
  const globalSegmentCap = Math.floor(globalTriangleCap / 2);
  const segmentsPerProjector = count > 0 ? Math.floor(globalSegmentCap / count) : 0;
  const allocatedSegments = segmentsPerProjector * count;
  return {
    tier,
    projectorCount: count,
    globalTriangleCap,
    globalSegmentCap,
    segmentsPerProjector,
    allocatedSegments,
    allocatedTriangles: allocatedSegments * 2,
    extraBufferBytes: allocatedSegments * ILDA_SCAN_ENERGY_BYTES_PER_SEGMENT,
  };
}

export interface IldaRibbonUpdate {
  readonly active: boolean;
  readonly fallback: boolean;
  readonly segments: number;
  readonly requiredSegments: number;
  readonly compactedLitPoints: number;
}

export interface IldaRibbonStats extends IldaRibbonUpdate {
  readonly capacitySegments: number;
  readonly capacityTriangles: number;
  readonly extraBufferBytes: number;
  readonly uploadBytes: number;
}

export const ILDA_SCAN_ENERGY_VERT = /* glsl */`
#include <clipping_planes_pars_vertex>
attribute vec3 other;
attribute vec3 ribbonColor;
attribute float edge;
uniform vec4 uViewport;
flat varying vec4 vScreenLine;
flat varying vec3 vScreenSize;
flat varying float vRadialFade;
varying vec3 vRibbonColor;
varying float vViewDepth;

void main() {
  bool atEnd = abs(edge) > 1.5;
  float sideSign = edge < 0.0 ? -1.0 : 1.0;
  vec3 localStart = atEnd ? other : position;
  vec3 localEnd = atEnd ? position : other;
  vec3 viewStart = (modelViewMatrix * vec4(localStart, 1.0)).xyz;
  vec3 viewEnd = (modelViewMatrix * vec4(localEnd, 1.0)).xyz;
  vec3 authoredStart = viewStart;
  vec3 authoredEnd = viewEnd;
  vec4 clipStart = projectionMatrix * vec4(viewStart, 1.0);
  vec4 clipEnd = projectionMatrix * vec4(viewEnd, 1.0);
  // Trim in homogeneous coordinates before dividing by w or growing the proxy.
  const float clipInset = 1e-5;
  float startPlane = clipStart.z + clipStart.w - clipInset;
  float endPlane = clipEnd.z + clipEnd.w - clipInset;
  if (max(startPlane, endPlane) < 0.0) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }
  if (min(startPlane, endPlane) < 0.0) {
    float cut = startPlane / (startPlane - endPlane);
    vec3 cutView = mix(viewStart, viewEnd, cut);
    vec4 cutClip = mix(clipStart, clipEnd, cut);
    if (startPlane < 0.0) {
      viewStart = cutView;
      clipStart = cutClip;
    } else {
      viewEnd = cutView;
      clipEnd = cutClip;
    }
  }

  vec2 pixelScale = uViewport.zw * 0.5;
  vec2 ndcStart = clipStart.xy / clipStart.w;
  vec2 ndcEnd = clipEnd.xy / clipEnd.w;
  vec2 pixelDelta = (ndcEnd - ndcStart) * pixelScale;
  float pixelLength = length(pixelDelta);
  if (pixelLength < 1e-4) {
    gl_Position = vec4(0.0, 0.0, -2.0, 1.0);
    return;
  }
  vec2 tangent = pixelDelta / pixelLength;
  vec2 normal = vec2(-tangent.y, tangent.x);
  vec3 segment = viewEnd - viewStart;
  float segmentLenSq = dot(segment, segment);
  float closestT = clamp(dot(-viewStart, segment) / max(segmentLenSq, 1e-12), 0.0, 1.0);
  vec3 closest = viewStart + segment * closestT;

  float throwDistance = max(abs(localStart.z), abs(localEnd.z));
  float halfWidth = 0.006 + min(0.044, throwDistance * 0.00062);
  // Project the ribbon's world-space width perpendicular to its pixel-space axis.
  vec3 side = cross(segment, projectionMatrix[2][3] == 0.0 ? vec3(0.0, 0.0, 1.0) : -closest);
  side *= inversesqrt(max(dot(side, side), 1e-24));
  vec4 offset = projectionMatrix * vec4(side * halfWidth, 0.0);
  float projectedStartWidth = dot((offset.xy - ndcStart * offset.w) * pixelScale, normal);
  side *= projectedStartWidth < 0.0 ? -1.0 : 1.0;
  float startWidth = abs(projectedStartWidth) / clipStart.w;
  float endWidth = abs(dot((offset.xy - ndcEnd * offset.w) * pixelScale, normal)) / clipEnd.w;
  vScreenLine = vec4(uViewport.xy + (ndcStart + 1.0) * pixelScale, tangent);
  vScreenSize = vec3(pixelLength, startWidth, endWidth);
  vec3 fadeClosest = closest;
  if (closest.z > -${ILDA_SCAN_ENERGY_NEAR_PLANE_FULL_M.toFixed(2)} &&
      (authoredStart.z > -0.18) != (authoredEnd.z > -0.18)) {
    // Keep the historical radial fade reference when a line crosses the eye.
    // The proxy still uses the real near plane and the fragment depth feather.
    vec3 authoredSpan = authoredEnd - authoredStart;
    float fadeCut = clamp((-${ILDA_SCAN_ENERGY_NEAR_PLANE_FULL_M.toFixed(2)} - authoredStart.z) / authoredSpan.z, 0.0, 1.0);
    vec2 fadeRange = authoredStart.z > -0.18 ? vec2(fadeCut, 1.0) : vec2(0.0, fadeCut);
    float fadeT = clamp(dot(-authoredStart, authoredSpan) / dot(authoredSpan, authoredSpan), fadeRange.x, fadeRange.y);
    fadeClosest = authoredStart + authoredSpan * fadeT;
  }
  vRadialFade = smoothstep(${ILDA_SCAN_ENERGY_NEAR_FADE_START_M.toFixed(2)}, ${ILDA_SCAN_ENERGY_NEAR_FADE_END_M.toFixed(2)}, length(fadeClosest));
  vRibbonColor = ribbonColor;
  vec3 viewPosition = atEnd ? viewEnd : viewStart;
  vViewDepth = -viewPosition.z;
  vec4 mvPosition = vec4(viewPosition + side * sideSign * halfWidth, 1.0);
  vec4 clip = atEnd ? clipEnd : clipStart;
  // Include the filter support and keep MSAA sample positions inside the proxy.
  // Use the larger end width in the guard band outside each tapered cap.
  const float guard = 1.5;
  float widthGuard = abs(endWidth - startWidth) * guard / max(guard, pixelLength);
  vec2 grow = normal * sideSign * ((atEnd ? endWidth : startWidth) + guard + widthGuard);
  grow += tangent * (atEnd ? guard : -guard);
  gl_Position = vec4(clip.xy + grow / pixelScale * clip.w, clip.zw);
  #include <clipping_planes_vertex>
}
`;

export const ILDA_SCAN_ENERGY_FRAG = /* glsl */`
#include <clipping_planes_pars_fragment>
uniform float uGain;
uniform float uHaze;
uniform float uMonochrome;
uniform vec3 uTint;
flat varying vec4 vScreenLine;
flat varying vec3 vScreenSize;
flat varying float vRadialFade;
varying vec3 vRibbonColor;
varying float vViewDepth;

// First and second antiderivatives of the original smoothstep lobes. A square
// pixel projected onto the line normal is the convolution of two 1D boxes.
vec2 profileIntegrals(float x, vec2 radii, bool halo) {
  float distanceFromCenter = abs(x);
  float inner = radii.x;
  float ramp = radii.y - inner;
  float d = max(0.0, distanceFromCenter - inner);
  float flatPart = min(distanceFromCenter, inner);
  float u = min(1.0, d / ramp);
  float u2 = u * u;
  float u3 = u2 * u;
  float first = halo
    ? u + u3 * (-2.0 + u * (1.0 + u * (1.8 + u * (-2.0 + u * (4.0 / 7.0)))))
    : u + u3 * (-1.0 + 0.5 * u);
  float second = halo
    ? u2 * (0.5 + u2 * (-0.5 + u * (0.2 + u * (0.3 + u * (-2.0 / 7.0 + u / 14.0)))))
    : u2 * (0.5 + u2 * (-0.25 + 0.10 * u));
  return vec2(sign(x) * (flatPart + first * ramp),
    0.5 * flatPart * flatPart + inner * d + (second * ramp + first * max(0.0, d - ramp)) * ramp);
}

float boxProfile(float x, vec2 radii, float a, float b, bool halo) {
  float lo = x - 0.5 * a;
  float hi = x + 0.5 * a;
  float coverage;
  if (b < 0.01) {
    coverage = (profileIntegrals(hi, radii, halo).x - profileIntegrals(lo, radii, halo).x) / a;
  } else {
    float halfMinor = 0.5 * b;
    coverage = (profileIntegrals(hi + halfMinor, radii, halo).y
      - profileIntegrals(hi - halfMinor, radii, halo).y
      - profileIntegrals(lo + halfMinor, radii, halo).y
      + profileIntegrals(lo - halfMinor, radii, halo).y) / (a * b);
  }
  return coverage;
}

// Integrate the same profile over the part of the pixel inside the butt caps.
// Green's theorem reduces the area integral to the four clipped pixel sides.
// The two new cap edges have zero longitudinal displacement and add nothing.
float cappedProfile(vec2 center, vec2 tangent, vec2 radii, bool halo) {
  vec2 edge = vec2(tangent.x, -tangent.y);
  vec2 corner = center - 0.5 * (edge + tangent.yx);
  float coverage = 0.0;
  for (int i = 0; i < 4; i++) {
    if (abs(edge.x) > 1e-6) {
      vec2 cuts = (vec2(0.0, vScreenSize.x) - corner.x) / edge.x;
      float begin = clamp(min(cuts.x, cuts.y), 0.0, 1.0);
      float end = clamp(max(cuts.x, cuts.y), 0.0, 1.0);
      if (end > begin) {
        float a = corner.y + edge.y * begin;
        float b = corner.y + edge.y * end;
        float average = abs(b - a) < 1e-4
          ? profileIntegrals(0.5 * (a + b), radii, halo).x
          : (profileIntegrals(b, radii, halo).y - profileIntegrals(a, radii, halo).y) / (b - a);
        coverage -= (end - begin) * edge.x * average;
      }
    }
    corner += edge;
    edge = vec2(-edge.y, edge.x);
  }
  return coverage;
}

float filteredProfile(vec2 center, vec2 tangent, vec2 radii, vec2 footprint, float ends, bool halo) {
  float across = abs(center.y);
  float value = 1.0 - smoothstep(radii.x, radii.y, across);
  if (halo) value *= value;
  if (radii.y >= 2.0) return value * ends;
  if (across >= radii.y + 0.5 * (footprint.x + footprint.y)) return 0.0;
  float coverage = 0.0;
  if (ends < 1.0) {
    coverage = cappedProfile(center, tangent, radii, halo);
  } else {
    coverage = boxProfile(across, radii, footprint.x, footprint.y, halo);
  }
  return mix(clamp(coverage, 0.0, 1.0), value * ends, smoothstep(1.0, 2.0, radii.y));
}

// Integral of the projected square pixel's trapezoidal footprint.
float capIntegral(float x, float major, float minor) {
  float halfFootprint = 0.5 * (major + minor);
  float y = clamp(x + halfFootprint, 0.0, major + minor);
  float edge = min(y, major + minor - y);
  float ramp = min(edge, minor);
  float area = (edge - ramp + 0.5 * ramp * ramp / max(minor, 1e-6)) / major;
  return y < halfFootprint ? area : 1.0 - area;
}

void main() {
  #include <clipping_planes_fragment>
  vec2 tangent = vScreenLine.zw;
  vec2 offset = gl_FragCoord.xy - vScreenLine.xy;
  float along = dot(offset, tangent);
  float across = dot(offset, vec2(-tangent.y, tangent.x));
  float t = clamp(along / vScreenSize.x, 0.0, 1.0);
  float width = max(1e-6, mix(vScreenSize.y, vScreenSize.z, t));
  vec2 footprint = abs(tangent);
  // Integrate the butt caps without adding light past joins or dropping short segments.
  float major = max(footprint.x, footprint.y);
  float minor = min(footprint.x, footprint.y);
  float ends = capIntegral(along, major, minor) - capIntegral(along - vScreenSize.x, major, minor);
  if (ends <= 0.0 || abs(across) >= width + 0.71) discard;
  vec2 axes = vec2(major, minor);
  vec2 center = vec2(along, across);
  float core = filteredProfile(center, tangent, vec2(0.0, 0.22 * width), axes, ends, false);
  float halo = filteredProfile(center, tangent, vec2(0.18, 1.0) * width, axes, ends, true);
  float haloGain = mix(0.10, 0.38, clamp(uHaze, 0.0, 1.0));
  float profile = core * 1.45 + halo * haloGain;
  float displayCoverage = 1.0;
  #if defined( TONE_MAPPING )
    if (ends < 1.0) {
      // Direct output blends after encoding. A shared cap splits the pixel's
      // display value, so two pieces of the same line add back to one.
      float fullCore = filteredProfile(center, tangent, vec2(0.0, 0.22 * width), axes, 1.0, false);
      float fullHalo = filteredProfile(center, tangent, vec2(0.18, 1.0) * width, axes, 1.0, true);
      float fullProfile = fullCore * 1.45 + fullHalo * haloGain;
      displayCoverage = clamp(profile / max(fullProfile, 1e-8), 0.0, 1.0);
      profile = fullProfile;
    }
  #endif
  float nearFade = vRadialFade * smoothstep(0.18, ${ILDA_SCAN_ENERGY_NEAR_PLANE_FULL_M.toFixed(2)}, vViewDepth);
  float luminance = dot(vRibbonColor, vec3(0.299, 0.587, 0.114));
  vec3 source = mix(vRibbonColor, vec3(luminance) * uTint, uMonochrome);
  gl_FragColor = vec4(source * uGain * profile * nearFade, nearFade);
  ${DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL}
  gl_FragColor.rgb *= displayCoverage;
}
`;

/**
 * One projector's optional fixed-capacity ribbon. The controller is the sole owner of its
 * geometry/material and never changes the clip's source-point timing metadata.
 */
export class IldaScanEnergyProjector {
  readonly geometry: THREE.BufferGeometry;
  readonly material: THREE.ShaderMaterial;
  readonly mesh: THREE.Mesh;
  readonly capacitySegments: number;
  readonly extraBufferBytes: number;

  private readonly clip: IldaClip;
  private readonly throwLengthM: number;
  private readonly positions: Float32Array;
  private readonly others: Float32Array;
  private readonly colors: Float32Array;
  private readonly edges: Float32Array;
  private readonly positionAttr: THREE.BufferAttribute;
  private readonly otherAttr: THREE.BufferAttribute;
  private readonly colorAttr: THREE.BufferAttribute;
  private readonly edgeAttr: THREE.BufferAttribute;
  private readonly compactX = new Float32Array(ILDA_MAX_POINTS_PER_FRAME);
  private readonly compactY = new Float32Array(ILDA_MAX_POINTS_PER_FRAME);
  private readonly compactR = new Float32Array(ILDA_MAX_POINTS_PER_FRAME);
  private readonly compactG = new Float32Array(ILDA_MAX_POINTS_PER_FRAME);
  private readonly compactB = new Float32Array(ILDA_MAX_POINTS_PER_FRAME);
  private readonly compactDwell = new Float32Array(ILDA_MAX_POINTS_PER_FRAME);
  private readonly compactBreak = new Uint8Array(ILDA_MAX_POINTS_PER_FRAME);
  private readonly compactEnergy = new Float32Array(ILDA_MAX_POINTS_PER_FRAME);
  private compactCount = 0;
  private compactOutlineSegments = 0;
  private cachedFrame = -1;
  private cachedMode: IldaRenderMode | null = null;
  private readonly last = { active: false, fallback: false, segments: 0, requiredSegments: 0, compactedLitPoints: 0 };
  private uploadBytes = 0;
  private disposed = false;

  constructor(clip: IldaClip, capacitySegments: number, singleColor: boolean, throwLengthM = LASER_BEAM_LENGTH_M) {
    this.clip = clip;
    this.throwLengthM = throwLengthM;
    this.capacitySegments = Math.max(0, Math.floor(capacitySegments));
    const vertices = this.capacitySegments * 6;
    this.positions = new Float32Array(vertices * 3);
    this.others = new Float32Array(vertices * 3);
    this.colors = new Float32Array(vertices * 3);
    this.edges = new Float32Array(vertices);
    this.extraBufferBytes = this.positions.byteLength + this.others.byteLength + this.colors.byteLength + this.edges.byteLength;

    this.positionAttr = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.otherAttr = new THREE.BufferAttribute(this.others, 3).setUsage(THREE.DynamicDrawUsage);
    this.colorAttr = new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage);
    this.edgeAttr = new THREE.BufferAttribute(this.edges, 1).setUsage(THREE.DynamicDrawUsage);
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', this.positionAttr);
    this.geometry.setAttribute('other', this.otherAttr);
    this.geometry.setAttribute('ribbonColor', this.colorAttr);
    this.geometry.setAttribute('edge', this.edgeAttr);
    this.geometry.setDrawRange(0, 0);

    this.material = new THREE.ShaderMaterial({
      clipping: true,
      vertexShader: ILDA_SCAN_ENERGY_VERT,
      fragmentShader: ILDA_SCAN_ENERGY_FRAG,
      uniforms: {
        uGain: { value: 0 },
        uHaze: { value: 0 },
        uMonochrome: { value: singleColor ? 1 : 0 },
        uTint: { value: new THREE.Color(0xffffff) },
        uViewport: { value: new THREE.Vector4() },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: true,
      side: THREE.DoubleSide,
    });
    this.mesh = withExportRole(new THREE.Mesh(this.geometry, this.material), 'preview');
    this.mesh.onBeforeRender = renderer => {
      renderer.getCurrentViewport(this.material.uniforms.uViewport.value);
      this.material.uniformsNeedUpdate = true;
    };
    this.mesh.name = 'ILDA scan-energy ribbon';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.userData.noBatch = true;
  }

  private compact(frame: IldaFrameSlice): void {
    let count = 0;
    let outlineSegments = 0;
    let previousLit = false;
    for (let i = 0; i < frame.count; i++) {
      const point = frame.offset + i;
      if (this.clip.blank[point] !== 0) {
        previousLit = false;
        continue;
      }
      const rawX = this.clip.xy[point * 2];
      const rawY = this.clip.xy[point * 2 + 1];
      if (previousLit && count > 0) {
        const prevPoint = point - 1;
        if (
          this.clip.blank[prevPoint] === 0 &&
          this.clip.xy[prevPoint * 2] === rawX &&
          this.clip.xy[prevPoint * 2 + 1] === rawY
        ) {
          this.compactDwell[count - 1] = Math.min(5, this.compactDwell[count - 1] + 1);
          const r = this.clip.rgb[point * 3] / 255;
          const g = this.clip.rgb[point * 3 + 1] / 255;
          const b = this.clip.rgb[point * 3 + 2] / 255;
          this.compactR[count - 1] = Math.max(this.compactR[count - 1], r);
          this.compactG[count - 1] = Math.max(this.compactG[count - 1], g);
          this.compactB[count - 1] = Math.max(this.compactB[count - 1], b);
          continue;
        }
      }

      const nx = normalizeIldaCoord(rawX);
      const ny = normalizeIldaCoord(rawY);
      const baseHalfExtent = Math.tan(Math.PI / 8) * this.throwLengthM;
      this.compactX[count] = nx * baseHalfExtent;
      this.compactY[count] = ny * baseHalfExtent;
      this.compactR[count] = this.clip.rgb[point * 3] / 255;
      this.compactG[count] = this.clip.rgb[point * 3 + 1] / 255;
      this.compactB[count] = this.clip.rgb[point * 3 + 2] / 255;
      this.compactDwell[count] = 1;
      this.compactBreak[count] = previousLit ? 0 : 1;
      if (previousLit) outlineSegments++;
      count++;
      previousLit = true;
    }

    for (let i = 0; i < count; i++) {
      let energy = 1 + 0.18 * Math.min(4, Math.max(0, this.compactDwell[i] - 1));
      const hasPrev = i > 0 && this.compactBreak[i] === 0;
      const hasNext = i + 1 < count && this.compactBreak[i + 1] === 0;
      if (hasPrev && hasNext) {
        const ax = this.compactX[i] - this.compactX[i - 1];
        const ay = this.compactY[i] - this.compactY[i - 1];
        const bx = this.compactX[i + 1] - this.compactX[i];
        const by = this.compactY[i + 1] - this.compactY[i];
        const al = Math.hypot(ax, ay);
        const bl = Math.hypot(bx, by);
        if (al > 1e-7 && bl > 1e-7) {
          const dot = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (al * bl)));
          energy += 0.35 * Math.sqrt(Math.max(0, (1 - dot) * 0.5));
        }
      }
      this.compactEnergy[i] = Math.min(1.8, energy);
    }
    this.compactCount = count;
    this.compactOutlineSegments = outlineSegments;
  }

  private writeSegment(
    segmentIndex: number,
    x0: number, y0: number, z0: number,
    x1: number, y1: number, z1: number,
    r0: number, g0: number, b0: number,
    r1: number, g1: number, b1: number,
  ): void {
    for (let v = 0; v < 6; v++) {
      const vertex = segmentIndex * 6 + v;
      const p3 = vertex * 3;
      const atStart = v === 0 || v === 1 || v === 3;
      this.positions[p3] = atStart ? x0 : x1;
      this.positions[p3 + 1] = atStart ? y0 : y1;
      this.positions[p3 + 2] = atStart ? z0 : z1;
      this.others[p3] = atStart ? x1 : x0;
      this.others[p3 + 1] = atStart ? y1 : y0;
      this.others[p3 + 2] = atStart ? z1 : z0;
      this.colors[p3] = atStart ? r0 : r1;
      this.colors[p3 + 1] = atStart ? g0 : g1;
      this.colors[p3 + 2] = atStart ? b0 : b1;
      this.edges[vertex] = v === 0 ? -1 : (v === 1 || v === 3 ? 1 : (v === 4 ? 2 : -2));
    }
  }

  updateFrame(frameIndex: number, mode: IldaRenderMode): IldaRibbonUpdate {
    if (this.disposed || this.clip.frames.length === 0 || this.capacitySegments <= 0) {
      this.geometry.setDrawRange(0, 0);
      this.uploadBytes = 0;
      this.last.active = false;
      this.last.fallback = true;
      this.last.segments = 0;
      this.last.requiredSegments = 0;
      this.last.compactedLitPoints = 0;
      return this.last;
    }
    const safeFrame = ((Math.floor(frameIndex) % this.clip.frames.length) + this.clip.frames.length) % this.clip.frames.length;
    if (this.cachedFrame === safeFrame && this.cachedMode === mode) return this.last;

    const frame = this.clip.frames[safeFrame];
    this.compact(frame);
    const rays = mode === 'graphic' ? 0 : this.compactCount;
    const outlines = mode === 'beam' ? 0 : this.compactOutlineSegments;
    const required = rays + outlines;
    this.cachedFrame = safeFrame;
    this.cachedMode = mode;

    if (required > this.capacitySegments) {
      this.geometry.setDrawRange(0, 0);
      this.uploadBytes = 0;
      this.last.active = false;
      this.last.fallback = true;
      this.last.segments = 0;
      this.last.requiredSegments = required;
      this.last.compactedLitPoints = this.compactCount;
      return this.last;
    }

    let segment = 0;
    const apertureZ = LASER_APERTURE_Z_M;
    const farZ = LASER_APERTURE_Z_M + this.throwLengthM;
    if (mode !== 'graphic') {
      for (let i = 0; i < this.compactCount; i++) {
        const energy = this.compactEnergy[i];
        this.writeSegment(
          segment++, 0, 0, apertureZ, this.compactX[i], this.compactY[i], farZ,
          this.compactR[i] * 2.5 * energy, this.compactG[i] * 2.5 * energy, this.compactB[i] * 2.5 * energy,
          this.compactR[i] * 0.25 * energy, this.compactG[i] * 0.25 * energy, this.compactB[i] * 0.25 * energy,
        );
      }
    }
    if (mode !== 'beam') {
      for (let i = 1; i < this.compactCount; i++) {
        if (this.compactBreak[i] !== 0) continue;
        const e0 = this.compactEnergy[i - 1];
        const e1 = this.compactEnergy[i];
        this.writeSegment(
          segment++, this.compactX[i - 1], this.compactY[i - 1], farZ, this.compactX[i], this.compactY[i], farZ,
          this.compactR[i - 1] * 1.8 * e0, this.compactG[i - 1] * 1.8 * e0, this.compactB[i - 1] * 1.8 * e0,
          this.compactR[i] * 1.8 * e1, this.compactG[i] * 1.8 * e1, this.compactB[i] * 1.8 * e1,
        );
      }
    }

    const vertices = segment * 6;
    this.positionAttr.needsUpdate = true;
    this.otherAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
    this.edgeAttr.needsUpdate = true;
    this.positionAttr.updateRanges.length = 0;
    this.otherAttr.updateRanges.length = 0;
    this.colorAttr.updateRanges.length = 0;
    this.edgeAttr.updateRanges.length = 0;
    this.positionAttr.addUpdateRange(0, vertices * 3);
    this.otherAttr.addUpdateRange(0, vertices * 3);
    this.colorAttr.addUpdateRange(0, vertices * 3);
    this.edgeAttr.addUpdateRange(0, vertices);
    this.geometry.setDrawRange(0, vertices);
    this.uploadBytes = segment * ILDA_SCAN_ENERGY_BYTES_PER_SEGMENT;
    this.last.active = segment > 0;
    this.last.fallback = false;
    this.last.segments = segment;
    this.last.requiredSegments = required;
    this.last.compactedLitPoints = this.compactCount;
    return this.last;
  }

  setAppearance(gain: number, haze: number, tint?: THREE.Color): void {
    this.material.uniforms.uGain.value = Number.isFinite(gain) ? Math.max(0, Math.min(1.5, gain)) : 0;
    this.material.uniforms.uHaze.value = Number.isFinite(haze) ? Math.max(0, Math.min(1, haze)) : 0;
    if (tint) (this.material.uniforms.uTint.value as THREE.Color).copy(tint);
  }

  getStats(): IldaRibbonStats {
    return {
      ...this.last,
      capacitySegments: this.capacitySegments,
      capacityTriangles: this.capacitySegments * 2,
      extraBufferBytes: this.extraBufferBytes,
      uploadBytes: this.uploadBytes,
    };
  }

  onContextRestored(): void {
    if (this.disposed) return;
    this.cachedFrame = -1;
    this.cachedMode = null;
    this.uploadBytes = 0;
    this.positionAttr.needsUpdate = true;
    this.otherAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
    this.edgeAttr.needsUpdate = true;
    this.material.needsUpdate = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.removeFromParent();
    this.mesh.visible = false;
    this.geometry.setDrawRange(0, 0);
    this.uploadBytes = 0;
    this.geometry.dispose();
    this.material.dispose();
  }
}
