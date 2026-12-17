import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import {
  CROWD_HUMAN_CLOTHING_COLORS,
  CROWD_HUMAN_SKIN_TONES,
  crowdModel,
  type CrowdModelId,
} from '../data/crowdModels';
import { withExportRole } from './exportRole';
import { mulberry32 } from './prng';
import { applyAtomicShaderPatch, registerShaderHook } from './shaderHookRegistry';
import { DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL } from './shaders';

/**
 * Sprint 5 Proportional Concertgoer Archetypes & Ballad Phone/Lighter Emitters (Section 10.3).
 *
 * - 4 proportional concertgoer archetypes (~180-240 tris each):
 *     1. `standing-casual`
 *     2. `hands-raised`
 *     3. `hoodie-one-arm`
 *     4. `phone-recording`
 * - Render-time variants preserving the existing Steamboat cartoon crowd as an explicit opt-in theme
 *   with zero show-schema modifications (`show-v1..v21` untouched).
 * - Optional ballad phone/lighter emitter batch (<= 300 instanced quads, 600 tris, 1 draw per view,
 *   cool 6500 K phone + warm 2200 K flame linear colors, gentle <= 1.5 Hz sway, blackout-gated,
 *   gated OFF in main-app VR per Fable Edit 24).
 */

export type ConcertCrowdArchetypeId =
  | 'standing-casual'
  | 'hands-raised'
  | 'hoodie-one-arm'
  | 'phone-recording';

export const CONCERT_CROWD_ARCHETYPES: readonly ConcertCrowdArchetypeId[] = Object.freeze([
  'standing-casual',
  'hands-raised',
  'hoodie-one-arm',
  'phone-recording',
]);

export const BALLAD_PHONE_MAX_INSTANCES = 300;
export const BALLAD_SWAY_MAX_HZ = 1.5;

// Locked B3 single-batch concert crowd template budgets & attribute layout (13 WebGL2 locations).
export const CONCERT_TEMPLATE_TRIANGLES = 224; // 140 body + 48 arms + 24 hood + 12 phone
export const CONCERT_TEMPLATE_VERTEX_LOCATIONS = 13; // position, normal, color [3] + instanceMatrix [4] + crowdDancer [1] + crowdArchetype [1] + crowdArmPart [1] + crowdSurface [1] + crowdSkinColor, crowdClothingColor [2]

export const CONCERT_ARCHETYPE_CODE: Readonly<Record<ConcertCrowdArchetypeId, number>> = Object.freeze({
  'standing-casual': 0,
  'hands-raised': 1,
  'hoodie-one-arm': 2,
  'phone-recording': 3,
});

export const CONCERT_PART_CODE = Object.freeze({
  BODY: 0,
  LEFT_ARM: 1,
  RIGHT_ARM: 2,
  HOOD: 3,
  PHONE: 4,
});

export const CONCERT_SURFACE_REGION = Object.freeze({
  SKIN: 0,
  TOP: 1,
  BOTTOMS: 2,
  PHONE: 3,
});

// Shared shader/CPU arm kinematics constants (kept strictly inside human-v2 0.34 m radius / 2.02 m height envelope).
export const CONCERT_ARM_MAX_PITCH_RAD = 2.95; // ~169° overhead raise
export const CONCERT_ARM_ELBOW_TUCK = 0.56;    // bends forearm inward during horizontal pass so radius <= 0.335 m
export const CONCERT_ARM_WAVE_MAX_RAD = 0.14;  // gentle side-to-side overhead wave

// Linear RGB equivalents of 6500 K cool OLED phone screen and 2200 K warm lighter flame.
export const PHONE_6500K_LINEAR = Object.freeze([0.74, 0.86, 1.00] as const);
export const FLAME_2200K_LINEAR = Object.freeze([1.00, 0.44, 0.11] as const);

function part(geo: THREE.BufferGeometry, x: number, y: number, z: number, rx = 0, ry = 0, rz = 0): THREE.BufferGeometry {
  if (rx !== 0) geo.rotateX(rx);
  if (ry !== 0) geo.rotateY(ry);
  if (rz !== 0) geo.rotateZ(rz);
  geo.translate(x, y, z);
  const nonIdx = geo.index ? geo.toNonIndexed() : geo;
  if (nonIdx !== geo) geo.dispose();
  if (!nonIdx.getAttribute('normal')) nonIdx.computeVertexNormals();
  return nonIdx;
}

/**
 * Build one proportional concertgoer archetype geometry (~180-240 triangles).
 * Standing height ~1.72 m, facing -Z (toward the stage), origin at feet y = 0.
 */
export function buildConcertArchetypeGeometry(archetype: ConcertCrowdArchetypeId): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Legs (2 tapered 6-seg cylinders = 48 tris)
  parts.push(part(new THREE.CylinderGeometry(0.082, 0.068, 0.84, 6, 1), -0.105, 0.42, 0));
  parts.push(part(new THREE.CylinderGeometry(0.082, 0.068, 0.84, 6, 1),  0.105, 0.42, 0));
  // Pelvis / hips (1 box = 12 tris)
  parts.push(part(new THREE.BoxGeometry(0.34, 0.16, 0.20), 0, 0.88, 0));
  // Torso (tapered 8-seg cylinder = 32 tris)
  const torsoTop = archetype === 'hoodie-one-arm' ? 0.215 : 0.195;
  parts.push(part(new THREE.CylinderGeometry(torsoTop, 0.165, 0.50, 8, 1), 0, 1.18, 0));
  // Neck + proportional head (8x4 low-poly sphere = 48 tris)
  parts.push(part(new THREE.SphereGeometry(0.108, 8, 4), 0, 1.56, -0.01));

  if (archetype === 'hoodie-one-arm') {
    // Hoodie collar / hood shell behind head (+24 tris)
    parts.push(part(new THREE.CylinderGeometry(0.14, 0.165, 0.18, 6, 1), 0, 1.49, 0.03, 0.18));
    // Left arm relaxed (+24 tris)
    parts.push(part(new THREE.CylinderGeometry(0.052, 0.044, 0.54, 6, 1), -0.24, 1.12, 0.01, 0, 0, 0.14));
    // Right arm raised in cheer (+24 tris)
    parts.push(part(new THREE.CylinderGeometry(0.050, 0.042, 0.58, 6, 1),  0.26, 1.62, -0.06, -0.26, 0, -0.22));
  } else if (archetype === 'hands-raised') {
    // Both arms raised high (+48 tris)
    parts.push(part(new THREE.CylinderGeometry(0.048, 0.040, 0.60, 6, 1), -0.27, 1.64, -0.05, -0.22, 0,  0.28));
    parts.push(part(new THREE.CylinderGeometry(0.048, 0.040, 0.60, 6, 1),  0.27, 1.64, -0.05, -0.22, 0, -0.28));
  } else if (archetype === 'phone-recording') {
    // Both forearms lifted forward toward stage holding a phone (+48 + 12 = 60 tris)
    parts.push(part(new THREE.CylinderGeometry(0.046, 0.038, 0.52, 6, 1), -0.18, 1.52, -0.16, -0.82, 0,  0.22));
    parts.push(part(new THREE.CylinderGeometry(0.046, 0.038, 0.52, 6, 1),  0.18, 1.52, -0.16, -0.82, 0, -0.22));
    parts.push(part(new THREE.BoxGeometry(0.085, 0.145, 0.014), 0, 1.72, -0.30));
  } else {
    // Standing casual: shoulders + relaxed arms (+48 tris)
    parts.push(part(new THREE.CylinderGeometry(0.050, 0.042, 0.54, 6, 1), -0.24, 1.12, 0.01, 0.06, 0,  0.10));
    parts.push(part(new THREE.CylinderGeometry(0.050, 0.042, 0.54, 6, 1),  0.24, 1.12, 0.01, 0.06, 0, -0.10));
  }

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error(`Failed to merge crowd archetype: ${archetype}`);
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

function indexedTemplatePart(
  geo: THREE.BufferGeometry,
  x: number,
  y: number,
  z: number,
  partCode: number,
  pivotX: number,
  pivotY: number,
  pivotZ: number,
  region: number,
  baseShade: number,
  rx = 0,
  ry = 0,
  rz = 0,
  screenMaskFn?: (nx: number, ny: number, nz: number) => number,
): THREE.BufferGeometry {
  if (rx !== 0) geo.rotateX(rx);
  if (ry !== 0) geo.rotateY(ry);
  if (rz !== 0) geo.rotateZ(rz);
  geo.translate(x, y, z);
  if (geo.getAttribute('uv')) geo.deleteAttribute('uv');
  if (!geo.getAttribute('normal')) geo.computeVertexNormals();
  const pos = geo.getAttribute('position') as THREE.BufferAttribute;
  const norm = geo.getAttribute('normal') as THREE.BufferAttribute;
  const count = pos.count;
  const colors = new Float32Array(count * 3);
  const armPart = new Float32Array(count * 4);
  const surface = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    colors[i * 3] = baseShade;
    colors[i * 3 + 1] = baseShade;
    colors[i * 3 + 2] = baseShade;
    armPart[i * 4] = partCode;
    armPart[i * 4 + 1] = pivotX;
    armPart[i * 4 + 2] = pivotY;
    armPart[i * 4 + 3] = pivotZ;
    const screen = screenMaskFn ? screenMaskFn(norm.getX(i), norm.getY(i), norm.getZ(i)) : 0;
    surface[i * 2] = region;
    surface[i * 2 + 1] = screen;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.setAttribute('crowdArmPart', new THREE.BufferAttribute(armPart, 4));
  geo.setAttribute('crowdSurface', new THREE.BufferAttribute(surface, 2));
  return geo;
}

/**
 * Build the locked single-batch indexed 224-triangle concert crowd template:
 * - 140 body (48 legs + 12 pelvis + 32 torso + 48 head)
 * -  48 arms (2 × 24 neutral rest cylinders pivoted at shoulders)
 * -  24 hood collar (collapsed locally unless archetype === 2)
 * -  12 embedded phone (collapsed locally unless archetype === 3)
 * - Exact 5 per-vertex attributes (`position`, `normal`, `color`, `crowdArmPart`, `crowdSurface`);
 *   no unused `uv`, no `instanceColor` (total 13/16 WebGL2 locations when instanced).
 * - Continuous animated bounds fit strictly inside both `stageforge-human-v1` (0.47 m / 2.15 m)
 *   and `stageforge-human-v2` (0.34 m / 2.02 m) standing envelopes across all archetypes and arm poses.
 */
export function buildConcertTemplateGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const { BODY, LEFT_ARM, RIGHT_ARM, HOOD, PHONE } = CONCERT_PART_CODE;
  const { SKIN, TOP, BOTTOMS, PHONE: PHONE_REGION } = CONCERT_SURFACE_REGION;

  // Body (140 tris): origin at feet y = 0, facing -Z toward stage.
  // Legs: 2 × 24 = 48 tris
  parts.push(indexedTemplatePart(new THREE.CylinderGeometry(0.075, 0.062, 0.80, 6, 1), -0.095, 0.40, 0, BODY, 0, 0, 0, BOTTOMS, 0.92));
  parts.push(indexedTemplatePart(new THREE.CylinderGeometry(0.075, 0.062, 0.80, 6, 1),  0.095, 0.40, 0, BODY, 0, 0, 0, BOTTOMS, 0.92));
  // Pelvis / hips: 12 tris
  parts.push(indexedTemplatePart(new THREE.BoxGeometry(0.32, 0.14, 0.18), 0, 0.85, 0, BODY, 0, 0, 0, BOTTOMS, 0.96));
  // Torso: 32 tris
  parts.push(indexedTemplatePart(new THREE.CylinderGeometry(0.185, 0.155, 0.46, 8, 1), 0, 1.15, 0, BODY, 0, 0, 0, TOP, 1.0));
  // Head: 48 tris
  parts.push(indexedTemplatePart(new THREE.SphereGeometry(0.102, 8, 4), 0, 1.50, -0.01, BODY, 0, 0, 0, SKIN, 1.0));

  // Arms (48 tris): hanging downward from shoulder pivots (+/-0.185, 1.34, 0.0) in neutral rest pose.
  parts.push(indexedTemplatePart(
    new THREE.CylinderGeometry(0.044, 0.036, 0.41, 6, 1),
    -0.185, 1.135, 0,
    LEFT_ARM, -0.185, 1.34, 0,
    TOP, 0.96,
  ));
  parts.push(indexedTemplatePart(
    new THREE.CylinderGeometry(0.044, 0.036, 0.41, 6, 1),
    0.185, 1.135, 0,
    RIGHT_ARM, 0.185, 1.34, 0,
    TOP, 0.96,
  ));

  // Hood collar shell (24 tris): collapses to pivot unless archetype === 2 ('hoodie-one-arm').
  parts.push(indexedTemplatePart(
    new THREE.CylinderGeometry(0.128, 0.152, 0.16, 6, 1),
    0, 1.44, 0.03,
    HOOD, 0, 1.44, 0.03,
    TOP, 0.88,
    0.16,
  ));

  // Embedded phone (12 tris): collapses to pivot unless archetype === 3 ('phone-recording').
  // Front & rear OLED screen faces carry screenMask = 1.0 so stage/FOH/balcony views read the screen glow.
  parts.push(indexedTemplatePart(
    new THREE.BoxGeometry(0.055, 0.090, 0.014),
    0, 1.63, -0.21,
    PHONE, 0, 1.63, -0.21,
    PHONE_REGION, 1.0,
    0, 0, 0,
    (_nx, _ny, nz) => (Math.abs(nz) > 0.5 ? 1.0 : 0.0),
  ));

  const merged = mergeGeometries(parts, false);
  for (const p of parts) p.dispose();
  if (!merged) throw new Error('Failed to merge concert crowd template geometry.');
  if (merged.getAttribute('uv')) merged.deleteAttribute('uv');
  const index = merged.getIndex();
  if (!index || index.count / 3 !== CONCERT_TEMPLATE_TRIANGLES) {
    merged.dispose();
    throw new Error(`Concert crowd template triangle count measured ${(index?.count ?? 0) / 3}, expected ${CONCERT_TEMPLATE_TRIANGLES}.`);
  }
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Resolve per-arm lift factor [0, 1] for a given archetype code and global concert arm lift [0, 1].
 * Exact CPU mirror of the `crowd-dance` concert template shader branch.
 */
export function resolveConcertArmLift(
  archetypeCode: number,
  partCode: number,
  globalArmLift: number,
  variation: number,
): number {
  const lift = Math.max(0, Math.min(1, globalArmLift));
  const v = variation;
  if (partCode === CONCERT_PART_CODE.LEFT_ARM) {
    if (archetypeCode === 1) return Math.min(1, 0.82 + 0.18 * lift); // hands-raised
    if (archetypeCode === 2) return 0.10 + 0.30 * lift * (0.6 + 0.4 * v); // hoodie-one-arm: left casual
    if (archetypeCode === 3) return 0.54 + 0.08 * lift; // phone-recording: holds phone forward-up
    return 0.06 + 0.76 * lift * (0.55 + 0.45 * v); // standing-casual: rises with crowd energy
  }
  if (partCode === CONCERT_PART_CODE.RIGHT_ARM) {
    if (archetypeCode === 1) return Math.min(1, 0.85 + 0.15 * lift);
    if (archetypeCode === 2) return Math.min(1, 0.78 + 0.22 * lift); // hoodie-one-arm: right arm raised
    if (archetypeCode === 3) return 0.54 + 0.08 * lift;
    return 0.06 + 0.76 * lift * (0.55 + 0.45 * v);
  }
  return 0;
}

/**
 * Exact CPU mirror of the `crowd-dance` concert template vertex deformation (used by continuous
 * animated-bounds admission tests so GPU deformation and CPU admission can never drift).
 */
export function deformConcertTemplateVertex(
  px: number,
  py: number,
  pz: number,
  nx: number,
  ny: number,
  nz: number,
  partCode: number,
  pivotX: number,
  pivotY: number,
  pivotZ: number,
  archetypeCode: number,
  globalArmLift: number,
  armWaveNorm: number,
  variation: number,
  outPos: [number, number, number],
  outNorm: [number, number, number],
): void {
  const waveClamped = Math.max(-1, Math.min(1, armWaveNorm));
  if (partCode === CONCERT_PART_CODE.HOOD) {
    if (archetypeCode !== 2) {
      outPos[0] = pivotX; outPos[1] = pivotY; outPos[2] = pivotZ;
      outNorm[0] = nx; outNorm[1] = ny; outNorm[2] = nz;
      return;
    }
    outPos[0] = px; outPos[1] = py; outPos[2] = pz;
    outNorm[0] = nx; outNorm[1] = ny; outNorm[2] = nz;
    return;
  }
  if (partCode === CONCERT_PART_CODE.PHONE) {
    if (archetypeCode !== 3) {
      outPos[0] = pivotX; outPos[1] = pivotY; outPos[2] = pivotZ;
      outNorm[0] = nx; outNorm[1] = ny; outNorm[2] = nz;
      return;
    }
    const swayX = waveClamped * 0.045;
    outPos[0] = px + swayX;
    outPos[1] = py + Math.abs(swayX) * 0.15;
    outPos[2] = pz;
    outNorm[0] = nx; outNorm[1] = ny; outNorm[2] = nz;
    return;
  }
  if (partCode === CONCERT_PART_CODE.LEFT_ARM || partCode === CONCERT_PART_CODE.RIGHT_ARM) {
    const lift = resolveConcertArmLift(archetypeCode, partCode, globalArmLift, variation);
    const theta = lift * CONCERT_ARM_MAX_PITCH_RAD;
    const c = Math.cos(theta);
    const s = Math.sin(theta);
    const tuck = 1.0 - CONCERT_ARM_ELBOW_TUCK * s;
    const rx = px - pivotX;
    const ry = py - pivotY;
    const rz = pz - pivotZ;
    // Pitch forward (-Z) then overhead (+Y) with bent-elbow Z tuck during horizontal pass.
    const py1 = ry * c - rz * s;
    const pz1 = (ry * s + rz * c) * tuck;
    // Gentle side-to-side wave around shoulder Z when arms are raised.
    const waveAngle = waveClamped * CONCERT_ARM_WAVE_MAX_RAD * lift;
    const cw = Math.cos(waveAngle);
    const sw = Math.sin(waveAngle);
    const px2 = rx * cw - py1 * sw;
    const py2 = rx * sw + py1 * cw;
    outPos[0] = pivotX + px2;
    outPos[1] = pivotY + py2;
    outPos[2] = pivotZ + pz1;

    // Matching inverse-transpose normal transform (rotate X, scale Z by 1/tuck, rotate Z, renormalize).
    const ny1 = ny * c - nz * s;
    const nz1 = (ny * s + nz * c) / tuck;
    const nx2 = nx * cw - ny1 * sw;
    const ny2 = nx * sw + ny1 * cw;
    const len = Math.hypot(nx2, ny2, nz1) || 1;
    outNorm[0] = nx2 / len;
    outNorm[1] = ny2 / len;
    outNorm[2] = nz1 / len;
    return;
  }
  outPos[0] = px; outPos[1] = py; outPos[2] = pz;
  outNorm[0] = nx; outNorm[1] = ny; outNorm[2] = nz;
}

export interface ConcertTemplateAnimatedBounds {
  readonly minY: number;
  readonly maxY: number;
  readonly maxRadiusM: number;
  readonly scaledMaxY: number;
  readonly maxScaleY: number;
  readonly trianglesPerInstance: number;
  readonly vertexLocations: number;
}

/**
 * Evaluate continuous animated extrema across all 4 archetypes, full arm lift [0, 1],
 * full wave [-1, 1], and variation [0, 1].
 */
export function evaluateConcertTemplateAnimatedBounds(
  geometry: THREE.BufferGeometry,
  maxScaleY = 1.12,
): ConcertTemplateAnimatedBounds {
  const index = geometry.getIndex();
  const pos = geometry.getAttribute('position') as THREE.BufferAttribute;
  const norm = geometry.getAttribute('normal') as THREE.BufferAttribute;
  const armPart = geometry.getAttribute('crowdArmPart') as THREE.BufferAttribute;
  const outPos: [number, number, number] = [0, 0, 0];
  const outNorm: [number, number, number] = [0, 1, 0];

  let minY = Infinity;
  let maxY = -Infinity;
  let maxRadiusM = 0;

  const liftSamples = 25; // steps of 0.0417 covering 0, 0.5, 1.0 and intermediate horizontal pass
  const waveSamples = [-1, -0.5, 0, 0.5, 1];
  const varSamples = [0, 0.5, 1];

  for (let arch = 0; arch <= 3; arch++) {
    for (let li = 0; li <= liftSamples; li++) {
      const lift = li / liftSamples;
      for (const wave of waveSamples) {
        for (const variation of varSamples) {
          for (let i = 0; i < pos.count; i++) {
            deformConcertTemplateVertex(
              pos.getX(i), pos.getY(i), pos.getZ(i),
              norm.getX(i), norm.getY(i), norm.getZ(i),
              armPart.getX(i), armPart.getY(i), armPart.getZ(i), armPart.getW(i),
              arch, lift, wave, variation,
              outPos, outNorm,
            );
            if (outPos[1] < minY) minY = outPos[1];
            if (outPos[1] > maxY) maxY = outPos[1];
            const r = Math.hypot(outPos[0], outPos[2]);
            if (r > maxRadiusM) maxRadiusM = r;
          }
        }
      }
    }
  }

  return {
    minY,
    maxY,
    maxRadiusM,
    scaledMaxY: maxY * maxScaleY,
    maxScaleY,
    trianglesPerInstance: index ? index.count / 3 : 0,
    vertexLocations: CONCERT_TEMPLATE_VERTEX_LOCATIONS,
  };
}

/**
 * Mandatory admission gate for the concert crowd template:
 * - Verifies indexed 224-triangle geometry and exact 5 per-vertex attributes (no unused UV).
 * - Verifies continuous animated bounds fit strictly inside every eligible source model's
 *   standing `clearanceRadiusM` and `maxHeightM` (plus optional dance-lean margin).
 */
export function validateConcertTemplateAdmission(
  geometry: THREE.BufferGeometry,
  sourceModelIds: readonly CrowdModelId[],
  maxScaleY = 1.12,
): ConcertTemplateAnimatedBounds {
  const index = geometry.getIndex();
  if (!index || index.count % 3 !== 0 || index.count / 3 !== CONCERT_TEMPLATE_TRIANGLES) {
    throw new Error(`Concert crowd template must be indexed with ${CONCERT_TEMPLATE_TRIANGLES} triangles.`);
  }
  if (geometry.getAttribute('uv')) {
    throw new Error('Concert crowd template must not allocate unused uv attribute.');
  }
  if (geometry.getAttribute('instanceColor')) {
    throw new Error('Concert crowd template must not allocate instanceColor attribute.');
  }
  for (const attr of ['position', 'normal', 'color', 'crowdArmPart', 'crowdSurface']) {
    if (!geometry.getAttribute(attr)) {
      throw new Error(`Concert crowd template missing required attribute "${attr}".`);
    }
  }
  const bounds = evaluateConcertTemplateAnimatedBounds(geometry, maxScaleY);
  if (bounds.minY < -0.01) {
    throw new Error(`Concert crowd template extends below floor pivot (minY=${bounds.minY.toFixed(4)}).`);
  }
  for (const modelId of sourceModelIds) {
    const spec = crowdModel(modelId);
    const standing = spec.poses.standing;
    if (bounds.maxRadiusM > standing.clearanceRadiusM + 1e-6) {
      throw new Error(
        `Concert crowd template animated radius ${bounds.maxRadiusM.toFixed(4)} m exceeds ${modelId} standing clearance ${standing.clearanceRadiusM} m.`,
      );
    }
    if (bounds.scaledMaxY > standing.maxHeightM + 1e-6) {
      throw new Error(
        `Concert crowd template animated height ${bounds.scaledMaxY.toFixed(4)} m exceeds ${modelId} standing maxHeight ${standing.maxHeightM} m.`,
      );
    }
  }
  return bounds;
}

export interface ConcertTemplateInstanceInput {
  readonly id: string;
  readonly phone?: boolean;
  readonly paletteIndex?: number;
  readonly skinIndex?: number;
  readonly clothingIndex?: number;
  readonly archetype?: ConcertCrowdArchetypeId;
}

/**
 * Populate the concert template's per-instance attributes (`crowdArchetype`, `crowdSkinColor`,
 * `crowdClothingColor`) without allocating unused `instanceColor`. Returns the resolved
 * archetype codes so callers know exact embedded-phone owners.
 */
export function populateConcertTemplateInstanceAttributes(
  geometry: THREE.BufferGeometry,
  instances: readonly ConcertTemplateInstanceInput[],
  seed = 0x1928cafe,
  ambientPhones = true,
): Uint8Array {
  const count = instances.length;
  const archetypes = new Float32Array(count);
  const archetypeCodes = new Uint8Array(count);
  const skinColors = new Float32Array(count * 3);
  const clothingColors = new Float32Array(count * 3);
  const rand = mulberry32(seed);
  const scratch = new THREE.Color();

  for (let i = 0; i < count; i++) {
    const inst = instances[i];
    const r = rand();
    let archId: ConcertCrowdArchetypeId;
    if (inst.archetype) {
      archId = inst.archetype;
    } else if (inst.phone) {
      archId = 'phone-recording';
    } else {
      archId = r < 0.44 || (r >= 0.86 && !ambientPhones) ? 'standing-casual'
        : r < 0.68 ? 'hands-raised'
          : r < 0.86 ? 'hoodie-one-arm'
            : 'phone-recording';
    }
    const code = CONCERT_ARCHETYPE_CODE[archId];
    archetypes[i] = code;
    archetypeCodes[i] = code;

    const skinIdx = inst.skinIndex !== undefined
      ? Math.abs(inst.skinIndex) % CROWD_HUMAN_SKIN_TONES.length
      : Math.floor(rand() * CROWD_HUMAN_SKIN_TONES.length);
    const clothIdx = inst.clothingIndex !== undefined
      ? Math.abs(inst.clothingIndex) % CROWD_HUMAN_CLOTHING_COLORS.length
      : inst.paletteIndex !== undefined
        ? Math.abs(inst.paletteIndex) % CROWD_HUMAN_CLOTHING_COLORS.length
        : Math.floor(rand() * CROWD_HUMAN_CLOTHING_COLORS.length);

    scratch.setHex(CROWD_HUMAN_SKIN_TONES[skinIdx]);
    skinColors[i * 3] = scratch.r;
    skinColors[i * 3 + 1] = scratch.g;
    skinColors[i * 3 + 2] = scratch.b;

    scratch.setHex(CROWD_HUMAN_CLOTHING_COLORS[clothIdx]);
    clothingColors[i * 3] = scratch.r;
    clothingColors[i * 3 + 1] = scratch.g;
    clothingColors[i * 3 + 2] = scratch.b;
  }

  geometry.setAttribute('crowdArchetype', new THREE.InstancedBufferAttribute(archetypes, 1));
  geometry.setAttribute('crowdSkinColor', new THREE.InstancedBufferAttribute(skinColors, 3));
  geometry.setAttribute('crowdClothingColor', new THREE.InstancedBufferAttribute(clothingColors, 3));
  return archetypeCodes;
}

const CONCERT_SURFACE_VERT_PARS = /* glsl */ `
attribute vec2 crowdSurface;
attribute vec3 crowdSkinColor;
attribute vec3 crowdClothingColor;
varying float vCrowdScreenMask;
attribute float crowdArchetype;
attribute vec4 crowdArmPart;
uniform float uCrowdArmLift;
uniform float uCrowdArmWave;

float concertArmLift(float arch, float partCode, float globalLift, float variation) {
  float lift = clamp(globalLift, 0.0, 1.0);
  float result = 0.0;
  if (partCode > 0.5 && partCode < 1.5) {
    if (arch > 0.5 && arch < 1.5) result = min(1.0, 0.82 + 0.18 * lift);
    else if (arch > 1.5 && arch < 2.5) result = 0.10 + 0.30 * lift * (0.6 + 0.4 * variation);
    else if (arch > 2.5) result = 0.54 + 0.08 * lift;
    else result = 0.06 + 0.76 * lift * (0.55 + 0.45 * variation);
  } else if (partCode > 1.5 && partCode < 2.5) {
    if (arch > 0.5 && arch < 1.5) result = min(1.0, 0.85 + 0.15 * lift);
    else if (arch > 1.5 && arch < 2.5) result = min(1.0, 0.78 + 0.22 * lift);
    else if (arch > 2.5) result = 0.54 + 0.08 * lift;
    else result = 0.06 + 0.76 * lift * (0.55 + 0.45 * variation);
  }
  return result;
}
`;

const CONCERT_SURFACE_VERT_COLOR = /* glsl */ `
#include <color_vertex>
{
  float cRegion = floor(crowdSurface.x + 0.5);
  vec3 cTint = cRegion < 0.5
    ? crowdSkinColor
    : cRegion < 1.5
      ? crowdClothingColor
      : cRegion < 2.5
        ? (crowdClothingColor * 0.34 + vec3(0.08))
        : mix(vec3(0.08), vec3(0.18), crowdSurface.y);
  #if defined( USE_COLOR_ALPHA )
    vColor.rgb *= cTint;
  #elif defined( USE_COLOR )
    vColor.rgb *= cTint;
  #endif
  vCrowdScreenMask = crowdSurface.y;
}
`;

const CONCERT_SURFACE_FRAG_PARS = /* glsl */ `
uniform float uCrowdPhoneGlow;
varying float vCrowdScreenMask;
`;

const CONCERT_SURFACE_FRAG_EMISSIVE = /* glsl */ `
#include <emissivemap_fragment>
totalEmissiveRadiance += vec3(${PHONE_6500K_LINEAR[0].toFixed(2)}, ${PHONE_6500K_LINEAR[1].toFixed(2)}, ${PHONE_6500K_LINEAR[2].toFixed(2)}) * (vCrowdScreenMask * uCrowdPhoneGlow);
`;

/**
 * Atomic shader hook `crowd-concert-surface` (order 20): applies per-instance skin/clothing/bottoms
 * palette tinting via `crowdSurface` regions and drives embedded OLED phone screen emission via
 * `uCrowdPhoneGlow` (strictly 0 on blackout or when `balladPhones` is off).
 */
export function attachConcertCrowdSurfaceHook(
  material: THREE.MeshStandardMaterial,
  phoneGlowUniform: { value: number } = { value: 0 },
): void {
  registerShaderHook(material, {
    id: 'crowd-concert-surface',
    cacheKey: '|crowd-concert-surface-v1',
    order: 20,
    patch: (shader) => {
      applyAtomicShaderPatch(shader, 'crowd-concert-surface', {
        uniforms: { uCrowdPhoneGlow: phoneGlowUniform },
        vertex: [
          { anchor: '#include <common>', replacement: `#include <common>\n${CONCERT_SURFACE_VERT_PARS}` },
          { anchor: '#include <color_vertex>', replacement: CONCERT_SURFACE_VERT_COLOR },
        ],
        fragment: [
          { anchor: '#include <common>', replacement: `#include <common>\n${CONCERT_SURFACE_FRAG_PARS}` },
          { anchor: '#include <emissivemap_fragment>', replacement: CONCERT_SURFACE_FRAG_EMISSIVE },
        ],
      });
    },
  });
}

export interface CrowdAnchorPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw?: number;
  readonly scale?: number;
  readonly archetype?: ConcertCrowdArchetypeId;
  readonly pose?: 'standing' | 'seated';
}

/** Highest point of a raised wrist, in metres at scale 1. The wristband shader and the phones both read these. */
export const WRIST_HIGH_STANDING = 2.05;
export const WRIST_HIGH_SEATED = 1.50;

/** Where a raised phone or lighter sits above the feet: the standing height, lowered the way the wristbands are for a seated person. */
export function raisedHandHeight(archetype: ConcertCrowdArchetypeId, pose: 'standing' | 'seated' | undefined, scale: number): number {
  const standing = archetype === 'phone-recording' ? 1.72 : 1.84;
  return standing * (pose === 'seated' ? WRIST_HIGH_SEATED / WRIST_HIGH_STANDING : 1) * scale;
}

/**
 * Deterministic seeded assignment of the 4 proportional archetypes with scale in [0.88, 1.12]
 * and yaw jitter for repeatable concert captures.
 */
export function assignConcertCrowdArchetypes(
  anchors: readonly CrowdAnchorPoint[],
  seed = 0x1928cafe,
): Array<{ x: number; y: number; z: number; yaw: number; scale: number; archetype: ConcertCrowdArchetypeId; phase: number; pose?: 'standing' | 'seated' }> {
  const rand = mulberry32(seed);
  return anchors.map((a) => {
    const r = rand();
    const archetype: ConcertCrowdArchetypeId = a.archetype ?? (
      r < 0.44 ? 'standing-casual'
        : r < 0.68 ? 'hands-raised'
          : r < 0.86 ? 'hoodie-one-arm'
            : 'phone-recording'
    );
    const scale = a.scale ?? (0.88 + rand() * 0.24);
    const yaw = (a.yaw ?? 0) + (rand() - 0.5) * 0.36;
    const phase = rand() * Math.PI * 2;
    return { x: a.x, y: a.y, z: a.z, yaw, scale, archetype, phase, pose: a.pose };
  });
}

const BALLAD_PHONE_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  attribute vec3 phoneAnchor;
  attribute vec4 phoneColorPhase; // linear RGB + phase rad
  attribute vec2 phoneSizeFreq;   // quadHalfSizeM, swayFreqHz (<= 1.5 Hz)
  uniform float uTime;
  uniform float uIntensity;
  varying vec2 vLocal;
  varying vec3 vColor;
  varying vec3 vWorld;

  void main() {
    vLocal = position.xy * 2.0; // [-1, 1]^2
    vColor = phoneColorPhase.rgb * uIntensity;
    float swayHz = min(phoneSizeFreq.y, 1.5);
    float sway = sin(uTime * swayHz * 6.2831853 + phoneColorPhase.w) * 0.085;
    vec3 worldCenter = phoneAnchor + vec3(sway, abs(sway) * 0.25, 0.0);
    // Per-eye camera billboard axes derived directly from viewMatrix (stereo-safe).
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 worldPos = worldCenter + (camRight * position.x + camUp * position.y) * (2.0 * phoneSizeFreq.x);
    vWorld = worldPos;
    vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

const BALLAD_PHONE_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  varying vec2 vLocal;
  varying vec3 vColor;
  varying vec3 vWorld;

  void main() {
    #include <clipping_planes_fragment>
    float power = max(vColor.r, max(vColor.g, vColor.b));
    if (power <= 0.001) discard;
    float r = length(vLocal);
    if (r >= 1.0) discard;
    float core = exp(-6.5 * r * r);
    float halo = 0.28 * (1.0 - smoothstep(0.15, 1.0, r));
    float nearEye = smoothstep(0.45, 1.25, length(cameraPosition - vWorld));
    float alpha = clamp((core + halo) * nearEye, 0.0, 1.0);
    gl_FragColor = vec4(vColor, alpha);
    ${DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL}
  }
`;

/**
 * Optional ballad phone/lighter emitter batch (<= 300 quads, 600 tris, 1 draw per view).
 * Anchored to raised-hand crowd positions, steady brightness, gentle <= 1.5 Hz sway,
 * strictly blackout-gated and disabled in main-app VR.
 */
export class BalladPhoneSystem {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly capacity: number;
  private readonly anchorAttr: THREE.InstancedBufferAttribute;
  private readonly colorPhaseAttr: THREE.InstancedBufferAttribute;
  private readonly sizeFreqAttr: THREE.InstancedBufferAttribute;
  private placedCount = 0;
  private enabled = false;

  constructor(scene: THREE.Scene, capacity = BALLAD_PHONE_MAX_INSTANCES) {
    this.capacity = Math.max(1, Math.min(BALLAD_PHONE_MAX_INSTANCES, Math.floor(capacity)));
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([
        -0.5, -0.5, 0,
         0.5, -0.5, 0,
         0.5,  0.5, 0,
        -0.5,  0.5, 0,
      ], 3),
    );
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.instanceCount = 0;

    this.anchorAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3);
    this.colorPhaseAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
    this.sizeFreqAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 2), 2);
    geo.setAttribute('phoneAnchor', this.anchorAttr);
    geo.setAttribute('phoneColorPhase', this.colorPhaseAttr);
    geo.setAttribute('phoneSizeFreq', this.sizeFreqAttr);

    const mat = new THREE.ShaderMaterial({
      clipping: true,
      vertexShader: BALLAD_PHONE_VERT,
      fragmentShader: BALLAD_PHONE_FRAG,
      uniforms: {
        uTime: { value: 0 },
        uIntensity: { value: 0 },
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: true,
    });

    this.mesh = withExportRole(new THREE.Mesh(geo, mat), 'preview');
    this.mesh.name = 'Ballad phone and lighter emitters';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** Anchor up to 300 emitters to raised-hand crowd positions with deterministic cool/warm mix. */
  rebuildFromCrowd(anchors: readonly CrowdAnchorPoint[], seed = 0xba11ad01): number {
    const assigned = assignConcertCrowdArchetypes(anchors, seed);
    const rand = mulberry32(seed ^ 0x55aa55aa);
    let count = 0;
    for (let i = 0; i < assigned.length && count < this.capacity; i++) {
      const p = assigned[i];
      if (p.archetype !== 'phone-recording' && p.archetype !== 'hands-raised' && rand() > 0.35) continue;
      const isFlame = rand() < 0.28;
      const col = isFlame ? FLAME_2200K_LINEAR : PHONE_6500K_LINEAR;
      const handH = raisedHandHeight(p.archetype, p.pose, p.scale);
      this.anchorAttr.setXYZ(count, p.x, p.y + handH, p.z - 0.18);
      this.colorPhaseAttr.setXYZW(count, col[0], col[1], col[2], p.phase);
      this.sizeFreqAttr.setXY(count, isFlame ? 0.058 : 0.050, 0.55 + rand() * 0.75); // <= 1.30 Hz <= 1.5 Hz
      count++;
    }
    this.placedCount = count;
    this.anchorAttr.needsUpdate = true;
    this.colorPhaseAttr.needsUpdate = true;
    this.sizeFreqAttr.needsUpdate = true;
    this.mesh.geometry.instanceCount = this.enabled ? count : 0;
    this.mesh.visible = this.enabled && count > 0;
    return count;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = Boolean(enabled);
    if (!this.enabled) {
      this.mesh.visible = false;
      this.mesh.geometry.instanceCount = 0;
      this.mesh.material.uniforms.uIntensity.value = 0;
    }
  }

  update(timeSec: number, previewMaster: number, blackout: boolean, allowedInCurrentXrMode: boolean): void {
    const active = this.enabled && allowedInCurrentXrMode && !blackout && previewMaster > 0.001 && this.placedCount > 0;
    this.mesh.material.uniforms.uTime.value = timeSec;
    this.mesh.material.uniforms.uIntensity.value = active ? previewMaster * 0.48 : 0;
    this.mesh.geometry.instanceCount = active ? this.placedCount : 0;
    this.mesh.visible = active;
  }

  getActiveCount(): number {
    return this.mesh.visible ? this.placedCount : 0;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}

export const WRISTBAND_MAX_INSTANCES = 680;

/** Fastest rates of the wristband patterns, in Hz per beat-per-second (beats/s = bpm / 60). */
export const WRISTBAND_WAVE_CYCLES_PER_BEAT = 0.25;
export const WRISTBAND_WASH_PULSES_PER_BEAT = 1;
export const WRISTBAND_SPARKLE_STEPS_PER_BEAT = 0.5;
export const WRISTBAND_INTENSITY = 1.8;

export interface WristbandAnchor {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly scaleY?: number;
  readonly pose?: 'standing' | 'seated';
}

export interface WristbandMix {
  wave: number;
  wash: number;
  sparkle: number;
  base: number;
}

export interface WristbandFrameInput {
  timeSec: number;
  dt: number;
  previewMaster: number;
  blackout: boolean;
  /** False in the Studio's headset preview. True on the headset show page. */
  allowed: boolean;
  /** Music position in beats. */
  beat: number;
  armLift: number;
  primaryR: number;
  primaryG: number;
  primaryB: number;
  accentR: number;
  accentG: number;
  accentB: number;
  frontZ: number;
  reducedMotion?: boolean;
}

const WRISTBAND_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  attribute vec3 wbAnchor;
  attribute vec4 wbParams; // scaleY, seated (0/1), random 0..1, raise amount 0.4..1
  uniform float uArmLift;
  varying vec2 vLocal;
  varying vec3 vWorld;
  varying vec3 vPerson; // person x, z and random
  void main() {
    vLocal = position.xy * 2.0;
    float seated = wbParams.y;
    float lo = mix(1.30, 0.95, seated);
    float hi = mix(${WRIST_HIGH_STANDING.toFixed(2)}, ${WRIST_HIGH_SEATED.toFixed(2)}, seated);
    float wristY = wbParams.x * mix(lo, hi, clamp(uArmLift * wbParams.w, 0.0, 1.0));
    vec3 worldCenter = wbAnchor + vec3((wbParams.z < 0.5 ? -0.24 : 0.24) + (wbParams.z - 0.5) * 0.16, wristY, 0.0);
    vPerson = vec3(wbAnchor.x, wbAnchor.z, wbParams.z);
    float dist = length(cameraPosition - worldCenter);
    float qh = max(0.07, dist * 0.0042);
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 worldPos = worldCenter + (camRight * position.x + camUp * position.y) * (2.0 * qh);
    vWorld = worldPos;
    vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

const WRISTBAND_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform float uIntensity;
  uniform vec4 uMix; // wave, wash, sparkle, base
  uniform float uBeat;
  uniform float uFrontZ;
  uniform float uReduced;
  uniform vec3 uPrimary;
  uniform vec3 uAccent;
  varying vec2 vLocal;
  varying vec3 vWorld;
  varying vec3 vPerson;
  void main() {
    #include <clipping_planes_fragment>
    if (uIntensity <= 0.001) discard;
    float r = length(vLocal);
    if (r >= 1.0) discard;
    float x = vPerson.x;
    float z = vPerson.y;
    float rnd = vPerson.z;
    float beat = uBeat;
    float wave = 0.0;
    float washCol = 0.5;
    float washB = 0.5;
    float spark = 0.0;
    if (uReduced < 0.5) {
      wave = smoothstep(0.55, 1.0, 0.5 + 0.5 * sin(6.2831853 * ((z - uFrontZ) * 0.07 - beat * 0.25)));
      washCol = 0.5 + 0.5 * sin(6.2831853 * (x * 0.035 + beat * 0.0625));
      washB = 0.5 + 0.3 * exp(-3.0 * fract(beat));
      float pick = fract(sin((rnd * 91.7 + floor(beat * 0.5)) * 127.1) * 43758.5453);
      spark = pick > 0.82 ? exp(-5.0 * fract(beat * 0.5)) : 0.0;
    }
    float waveT = wave * uMix.x;
    float washT = washB * uMix.y;
    float sparkT = spark * uMix.z;
    float sum = waveT + washT + sparkT + uMix.w;
    float bright = min(sum, 1.0);
    vec3 col = mix(uPrimary, uAccent, washCol);
    col = mix(col, vec3(1.0), 0.6 * clamp(sparkT / max(sum, 0.0001), 0.0, 1.0));
    float core = exp(-14.0 * r * r);
    vec3 vColor = mix(col, vec3(1.0), 0.45 * core) * bright * uIntensity;
    float power = max(vColor.r, max(vColor.g, vColor.b));
    if (power <= 0.001) discard;
    float halo = 0.28 * (1.0 - smoothstep(0.15, 1.0, r));
    float nearEye = smoothstep(0.45, 1.25, length(cameraPosition - vWorld));
    float alpha = clamp((core + halo) * nearEye, 0.0, 1.0);
    gl_FragColor = vec4(vColor, alpha);
    ${DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL}
  }
`;

/**
 * One glowing wristband per crowd member (<= 680 quads, 1,360 tris, 1 draw per view).
 * Pattern timing is a pure function of the music beat; brightness eases towards the target mix at
 * `min(1, dt * 3)` and is gated by blackout, master level, reduced motion and headset sessions.
 */
export class CrowdWristbandSystem {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly capacity = WRISTBAND_MAX_INSTANCES;
  private readonly anchorAttr: THREE.InstancedBufferAttribute;
  private readonly paramsAttr: THREE.InstancedBufferAttribute;
  private placedCount = 0;
  private enabled = false;
  private readonly mix: WristbandMix = { wave: 0, wash: 0, sparkle: 0, base: 0 };
  private readonly target: WristbandMix = { wave: 0, wash: 0, sparkle: 0, base: 0 };
  private lastBeat = Number.NaN;
  private drift = 0;
  private jumpHold = 0;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.InstancedBufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3),
    );
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.instanceCount = 0;
    this.anchorAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3);
    this.paramsAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
    geo.setAttribute('wbAnchor', this.anchorAttr);
    geo.setAttribute('wbParams', this.paramsAttr);

    const mat = new THREE.ShaderMaterial({
      clipping: true,
      vertexShader: WRISTBAND_VERT,
      fragmentShader: WRISTBAND_FRAG,
      uniforms: {
        uIntensity: { value: 0 },
        uArmLift: { value: 0 },
        uMix: { value: new THREE.Vector4() },
        uBeat: { value: 0 },
        uFrontZ: { value: 0 },
        uReduced: { value: 0 },
        uPrimary: { value: new THREE.Color(1, 1, 1) },
        uAccent: { value: new THREE.Color(1, 1, 1) },
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: true,
    });
    this.mesh = withExportRole(new THREE.Mesh(geo, mat), 'preview');
    this.mesh.name = 'Crowd wristbands';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  /** One wristband per person in crowd order (at most 680). Returns how many were placed. */
  rebuildFromCrowd(anchors: readonly WristbandAnchor[]): number {
    const rand = mulberry32(0x57a1b4d);
    const count = Math.min(anchors.length, this.capacity);
    for (let i = 0; i < count; i++) {
      const a = anchors[i];
      const rnd = rand();
      const raise = 0.4 + 0.6 * rand();
      this.anchorAttr.setXYZ(i, a.x, a.y, a.z);
      this.paramsAttr.setXYZW(i, a.scaleY ?? 1, a.pose === 'seated' ? 1 : 0, rnd, raise);
    }
    this.placedCount = count;
    this.anchorAttr.needsUpdate = true;
    this.paramsAttr.needsUpdate = true;
    this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
    return count;
  }

  setEnabled(on: boolean): void {
    this.enabled = Boolean(on);
    if (!this.enabled) this.hide();
  }

  setTargetMix(wave: number, wash: number, sparkle: number, base: number): void {
    this.target.wave = wave;
    this.target.wash = wash;
    this.target.sparkle = sparkle;
    this.target.base = base;
  }

  update(input: WristbandFrameInput): void {
    const dt = Math.max(0, input.dt);
    const k = Math.min(1, dt * 3);
    const m = this.mix;
    const t = this.target;
    // Moving the track slider makes the beat jump many times a second. After a jump, hold the patterns dark and
    // the colours still for half a second, so nothing can flicker. Normal play never passes three beats a second,
    // so anything above that adds up in `drift`, which also catches many small steps (a held arrow key).
    const step = Math.abs(input.beat - this.lastBeat);
    this.lastBeat = input.beat;
    if (Number.isFinite(step)) this.drift = Math.max(0, this.drift + step - dt * 3);
    if (this.drift > 0.15) {
      this.drift = 0;
      this.jumpHold = 0.5;
      m.wave = m.wash = m.sparkle = 0;
    } else {
      this.jumpHold = Math.max(0, this.jumpHold - dt);
    }
    const on = this.jumpHold > 0 ? 0 : 1;
    m.wave += (t.wave * on - m.wave) * k;
    m.wash += (t.wash * on - m.wash) * k;
    m.sparkle += (t.sparkle * on - m.sparkle) * k;
    m.base += (t.base - m.base) * k;
    const active =
      this.enabled && input.allowed && !input.blackout && input.previewMaster > 0.001 && this.placedCount > 0;
    if (!active) {
      this.hide();
      return;
    }
    const lit = m.wave + m.wash + m.sparkle + m.base > 0.002;
    const u = this.mesh.material.uniforms;
    u.uIntensity.value = lit ? input.previewMaster * WRISTBAND_INTENSITY : 0;
    u.uArmLift.value = input.armLift;
    u.uMix.value.set(m.wave, m.wash, m.sparkle, m.base);
    if (on) u.uBeat.value = input.beat;
    u.uFrontZ.value = input.frontZ;
    u.uReduced.value = input.reducedMotion ? 1 : 0;
    u.uPrimary.value.setRGB(input.primaryR, input.primaryG, input.primaryB);
    u.uAccent.value.setRGB(input.accentR, input.accentG, input.accentB);
    this.mesh.geometry.instanceCount = lit ? this.placedCount : 0;
    this.mesh.visible = lit;
  }

  private hide(): void {
    this.mesh.visible = false;
    this.mesh.geometry.instanceCount = 0;
    this.mesh.material.uniforms.uIntensity.value = 0;
  }

  getActiveCount(): number {
    return this.mesh.visible ? this.mesh.geometry.instanceCount : 0;
  }

  getMix(): Readonly<WristbandMix> {
    return this.mix;
  }

  dispose(): void {
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
