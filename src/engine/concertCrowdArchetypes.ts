import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { withExportRole } from './exportRole';
import { mulberry32 } from './prng';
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

export interface CrowdAnchorPoint {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly yaw?: number;
  readonly scale?: number;
  readonly archetype?: ConcertCrowdArchetypeId;
}

/**
 * Deterministic seeded assignment of the 4 proportional archetypes with scale in [0.88, 1.12]
 * and yaw jitter for repeatable concert captures.
 */
export function assignConcertCrowdArchetypes(
  anchors: readonly CrowdAnchorPoint[],
  seed = 0x1928cafe,
): Array<{ x: number; y: number; z: number; yaw: number; scale: number; archetype: ConcertCrowdArchetypeId; phase: number }> {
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
    return { x: a.x, y: a.y, z: a.z, yaw, scale, archetype, phase };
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
      const handH = (p.archetype === 'phone-recording' ? 1.72 : 1.84) * p.scale;
      this.anchorAttr.setXYZ(count, p.x, p.y + handH, p.z - 0.18);
      this.colorPhaseAttr.setXYZW(count, col[0], col[1], col[2], p.phase);
      this.sizeFreqAttr.setXY(count, isFlame ? 0.085 : 0.072, 0.55 + rand() * 0.75); // <= 1.30 Hz <= 1.5 Hz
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
    this.mesh.material.uniforms.uIntensity.value = active ? Math.min(1.0, previewMaster * 0.85) : 0;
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
