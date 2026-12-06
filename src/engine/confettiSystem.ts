import * as THREE from 'three';
import { withExportRole } from './exportRole';
import { mulberry32 } from './prng';
import { DIRECT_OUTPUT_SURFACE_TAIL_GLSL } from './shaders';

/**
 * Sprint B3 Standalone Lazy Confetti System (`src/engine/confettiSystem.ts`).
 *
 * Locked technical contract:
 * - One instanced matte two-sided quad batch (`1` draw/view, `2` tris/ribbon, `0` textures, `0` emissive).
 * - Tier capacities: `4,000` high (`8,000` tris/view), `1,200` low (`2,400` tris/view), `800` XR (`1,600` tris/view).
 * - Closed-form deterministic absolute-age kinematics (NO accumulated-`dt` simulation, identical across
 *   forward/backward timeline seeks and repeats).
 * - Immediate suppression (`visible = false`, `instanceCount = 0`) when disabled, on blackout, or outside
 *   finite burst lifetime `[0, CONFETTI_BURST_DURATION_SEC)`.
 * - 6 WebGL2 vertex attribute locations (`position`, `normal`, `confettiLaunch`, `confettiVel`, `confettiSpin`, `confettiColor`).
 */

export type ConfettiTier = 'high' | 'low' | 'xr';

export const CONFETTI_CAPACITY_BY_TIER: Readonly<Record<ConfettiTier, number>> = Object.freeze({
  high: 4_000,
  low: 1_200,
  xr: 800,
});

export const CONFETTI_BURST_DURATION_SEC = 14.0;
export const CONFETTI_LAUNCH_WINDOW_SEC = 1.35;
export const CONFETTI_FLOOR_SETTLE_Y = 0.018;
export const CONFETTI_TRIANGLES_PER_RIBBON = 2;
export const CONFETTI_VERTEX_LOCATIONS = 6;

// High-saturation matte paper palette in linear RGB (warm gold, concert cyan, magenta, coral, crisp ivory, emerald).
const CONFETTI_PALETTE_LINEAR: readonly (readonly [number, number, number])[] = Object.freeze([
  [0.95, 0.72, 0.14], // warm gold
  [0.14, 0.78, 0.96], // stage cyan
  [0.94, 0.22, 0.56], // electric magenta
  [0.96, 0.94, 0.88], // matte ivory
  [0.96, 0.36, 0.16], // vivid coral
  [0.18, 0.86, 0.48], // concert emerald
]);

export interface ConfettiBurstLayout {
  readonly stageWidth: number;
  readonly stageDepth: number;
  readonly stageHeight: number;
  readonly roofY: number;
}

export interface ConfettiFrameInput {
  /** Deterministic absolute burst age in seconds (e.g. from `resolveTakeFrame().resolvedConfettiBurst.ageSeconds` or live activation). */
  readonly ageSeconds: number;
  readonly enabled: boolean;
  readonly blackout: boolean;
  readonly allowedInCurrentXrMode: boolean;
  /** Current stage light power [0, 1+] (zero on dark openings/blackout). */
  readonly stagePower: number;
  readonly primaryR: number;
  readonly primaryG: number;
  readonly primaryB: number;
  readonly accentR: number;
  readonly accentG: number;
  readonly accentB: number;
  readonly ambientGain: number;
  /** Optional active tier override (e.g. switch down to `'xr'` 800 cap when entering WebXR). */
  readonly activeTier?: ConfettiTier;
  /** Optional triangle-pressure capacity clamp (<= tier capacity). */
  readonly maxInstances?: number;
}

export interface ConfettiStats {
  readonly tier: ConfettiTier;
  readonly capacity: number;
  readonly activeInstances: number;
  readonly submittedTriangles: number;
  readonly textures: 0;
  readonly emissive: 0;
  readonly ageSeconds: number;
}

const CONFETTI_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  attribute vec4 confettiLaunch; // xyz = origin, w = launch delay sec
  attribute vec4 confettiVel;    // xyz = initial velocity m/s, w = drag (1/s)
  attribute vec4 confettiSpin;   // xyz = spin rates rad/s, w = lateral flutter amp m
  attribute vec4 confettiColor;  // rgb = matte paper albedo, w = ribbon scale m

  uniform float uBurstAge;
  uniform float uBurstDuration;

  varying vec3 vAlbedo;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying float vFade;

  void main() {
    float localAge = uBurstAge - confettiLaunch.w;
    if (localAge <= 0.0 || uBurstAge >= uBurstDuration) {
      // Collapse unlaunched or expired ribbons cleanly behind clip space.
      vFade = 0.0;
      vAlbedo = vec3(0.0);
      vWorldNormal = vec3(0.0, 1.0, 0.0);
      vWorldPos = vec3(0.0);
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    // Closed-form exponential drag + terminal fall velocity (exact analytical integral, zero dt drift).
    float drag = max(confettiVel.w, 0.25);
    float invDrag = 1.0 / drag;
    float expTerm = 1.0 - exp(-drag * localAge);
    float termVy = -1.35 - 0.55 * fract(confettiSpin.z * 0.37);

    vec3 center = confettiLaunch.xyz;
    center.x += confettiVel.x * expTerm * invDrag;
    center.z += confettiVel.z * expTerm * invDrag;
    center.y += (confettiVel.y - termVy) * expTerm * invDrag + termVy * localAge;

    // Gentle aerodynamic flutter while airborne (damped once settled on the floor).
    float settled = step(center.y, ${CONFETTI_FLOOR_SETTLE_Y.toFixed(3)});
    float airWeight = 1.0 - settled;
    float flutterPhase = localAge * (2.6 + abs(confettiSpin.x) * 0.35) + confettiLaunch.w * 7.1;
    center.x += sin(flutterPhase) * confettiSpin.w * airWeight * min(1.0, localAge * 0.65);
    center.z += cos(flutterPhase * 0.83) * confettiSpin.w * 0.72 * airWeight * min(1.0, localAge * 0.65);
    center.y = max(center.y, ${CONFETTI_FLOOR_SETTLE_Y.toFixed(3)});

    // Deterministic 3-axis ribbon tumble (flattened gently onto floor once settled).
    float spinT = localAge * airWeight + (settled > 0.5 ? confettiLaunch.w * 1.9 : 0.0);
    float ax = confettiSpin.x * spinT * airWeight + settled * 1.5707963;
    float ay = confettiSpin.y * spinT;
    float az = confettiSpin.z * spinT * airWeight;

    float cx = cos(ax), sx = sin(ax);
    float cy = cos(ay), sy = sin(ay);
    float cz = cos(az), sz = sin(az);

    vec3 localP = vec3(position.x * confettiColor.w, position.y * confettiColor.w * 0.46, 0.0);
    // Rotate Z -> X -> Y
    vec3 p1 = vec3(localP.x * cz - localP.y * sz, localP.x * sz + localP.y * cz, localP.z);
    vec3 p2 = vec3(p1.x, p1.y * cx - p1.z * sx, p1.y * sx + p1.z * cx);
    vec3 p3 = vec3(p2.x * cy + p2.z * sy, p2.y, -p2.x * sy + p2.z * cy);

    vec3 n1 = vec3(normal.x * cz - normal.y * sz, normal.x * sz + normal.y * cz, normal.z);
    vec3 n2 = vec3(n1.x, n1.y * cx - n1.z * sx, n1.y * sx + n1.z * cx);
    vec3 n3 = normalize(vec3(n2.x * cy + n2.z * sy, n2.y, -n2.x * sy + n2.z * cy));

    vec3 worldPos = center + p3;
    vWorldPos = worldPos;
    vWorldNormal = n3;
    vAlbedo = confettiColor.rgb;
    // Crisp pop-in over 60 ms, smooth fade-out over the final 1.6 s of finite burst duration.
    float fadeIn = smoothstep(0.0, 0.06, localAge);
    float fadeOut = 1.0 - smoothstep(uBurstDuration - 1.6, uBurstDuration, uBurstAge);
    vFade = fadeIn * fadeOut;

    vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

const CONFETTI_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform vec3 uStageLight0;
  uniform vec3 uStageLight1;
  uniform vec3 uAmbientLight;
  uniform float uIntensity;

  varying vec3 vAlbedo;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying float vFade;

  void main() {
    #include <clipping_planes_fragment>
    float nearEye = smoothstep(0.40, 1.15, length(cameraPosition - vWorldPos));
    float alpha = vFade * nearEye * step(0.001, uIntensity);
    if (alpha <= 0.01) discard;

    // Two-sided matte diffuse reflection ONLY (strictly zero emissive term; blackout -> black & unsubmitted).
    vec3 N = normalize(gl_FrontFacing ? vWorldNormal : -vWorldNormal);
    vec3 L0 = normalize(vec3(-0.35, 0.72, -0.60)); // Stage left overhead key
    vec3 L1 = normalize(vec3( 0.42, 0.66, -0.62)); // Stage right accent key
    float wrap0 = clamp((dot(N, L0) + 0.45) / 1.45, 0.0, 1.0);
    float wrap1 = clamp((dot(N, L1) + 0.45) / 1.45, 0.0, 1.0);
    vec3 lit = vAlbedo * (uAmbientLight + uStageLight0 * (0.28 + 0.72 * wrap0) + uStageLight1 * (0.22 + 0.78 * wrap1));
    gl_FragColor = vec4(lit * uIntensity, alpha);
    ${DIRECT_OUTPUT_SURFACE_TAIL_GLSL}
  }
`;

/**
 * Exact CPU mirror of the closed-form confetti kinematics for deterministic seek/repeat unit tests.
 */
export function evaluateConfettiRibbonAtAge(
  launchX: number,
  launchY: number,
  launchZ: number,
  delaySec: number,
  vx: number,
  vy: number,
  vz: number,
  drag: number,
  spinX: number,
  spinZ: number,
  flutterAmp: number,
  burstAgeSec: number,
): { active: boolean; x: number; y: number; z: number; fade: number } {
  const localAge = burstAgeSec - delaySec;
  if (localAge <= 0 || burstAgeSec >= CONFETTI_BURST_DURATION_SEC) {
    return { active: false, x: launchX, y: launchY, z: launchZ, fade: 0 };
  }
  const safeDrag = Math.max(drag, 0.25);
  const invDrag = 1 / safeDrag;
  const expTerm = 1 - Math.exp(-safeDrag * localAge);
  const fracSpin = spinZ * 0.37 - Math.floor(spinZ * 0.37);
  const termVy = -1.35 - 0.55 * fracSpin;

  let x = launchX + vx * expTerm * invDrag;
  let z = launchZ + vz * expTerm * invDrag;
  let y = launchY + (vy - termVy) * expTerm * invDrag + termVy * localAge;

  const settled = y <= CONFETTI_FLOOR_SETTLE_Y ? 1 : 0;
  const airWeight = 1 - settled;
  const flutterPhase = localAge * (2.6 + Math.abs(spinX) * 0.35) + delaySec * 7.1;
  const flutterRamp = Math.min(1, localAge * 0.65);
  x += Math.sin(flutterPhase) * flutterAmp * airWeight * flutterRamp;
  z += Math.cos(flutterPhase * 0.83) * flutterAmp * 0.72 * airWeight * flutterRamp;
  y = Math.max(y, CONFETTI_FLOOR_SETTLE_Y);

  const smooth = (edge0: number, edge1: number, v: number) => {
    const t = Math.max(0, Math.min(1, (v - edge0) / (edge1 - edge0)));
    return t * t * (3 - 2 * t);
  };
  const fade = smooth(0, 0.06, localAge) * (1 - smooth(CONFETTI_BURST_DURATION_SEC - 1.6, CONFETTI_BURST_DURATION_SEC, burstAgeSec));
  return { active: fade > 0.01, x, y, z, fade };
}

/**
 * Standalone lazy single-batch matte confetti system (`1` draw/view, `0` textures, `0` emissive).
 */
export class ConfettiSystem {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly maxTier: ConfettiTier;
  readonly capacity: number;
  private readonly launchAttr: THREE.InstancedBufferAttribute;
  private readonly velAttr: THREE.InstancedBufferAttribute;
  private readonly spinAttr: THREE.InstancedBufferAttribute;
  private readonly colorAttr: THREE.InstancedBufferAttribute;
  private activeTier: ConfettiTier;
  private activeInstances = 0;
  private lastAgeSeconds = 0;

  constructor(scene: THREE.Scene, tier: ConfettiTier = 'high', seed = 0xc0ffee57) {
    this.maxTier = tier;
    this.activeTier = tier;
    this.capacity = CONFETTI_CAPACITY_BY_TIER[tier];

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
    geo.setAttribute(
      'normal',
      new THREE.Float32BufferAttribute([
        0, 0, 1,
        0, 0, 1,
        0, 0, 1,
        0, 0, 1,
      ], 3),
    );
    geo.setIndex([0, 1, 2, 0, 2, 3]);
    geo.instanceCount = 0;

    this.launchAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
    this.velAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
    this.spinAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
    this.colorAttr = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 4), 4);
    geo.setAttribute('confettiLaunch', this.launchAttr);
    geo.setAttribute('confettiVel', this.velAttr);
    geo.setAttribute('confettiSpin', this.spinAttr);
    geo.setAttribute('confettiColor', this.colorAttr);

    const mat = new THREE.ShaderMaterial({
      clipping: true,
      vertexShader: CONFETTI_VERT,
      fragmentShader: CONFETTI_FRAG,
      uniforms: {
        uBurstAge: { value: 0 },
        uBurstDuration: { value: CONFETTI_BURST_DURATION_SEC },
        uStageLight0: { value: new THREE.Vector3(0, 0, 0) },
        uStageLight1: { value: new THREE.Vector3(0, 0, 0) },
        uAmbientLight: { value: new THREE.Vector3(0, 0, 0) },
        uIntensity: { value: 0 },
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      toneMapped: true,
    });

    this.mesh = withExportRole(new THREE.Mesh(geo, mat), 'preview');
    this.mesh.name = 'Concert confetti ribbons';
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    scene.add(this.mesh);

    this.rebuildForLayout({ stageWidth: 22, stageDepth: 11, stageHeight: 1.8, roofY: 14 }, seed);
  }

  /** Populate deterministic static cannon launch attributes for the active venue/rig dimensions. */
  public rebuildForLayout(layout: ConfettiBurstLayout, seed = 0xc0ffee57): void {
    const rand = mulberry32(seed);
    const halfW = Math.max(4, layout.stageWidth * 0.48);
    const frontZ = layout.stageDepth * 0.5;
    const launchY = Math.max(layout.stageHeight + 0.25, 1.4);
    const maxLift = Math.max(5.5, Math.min(13.5, layout.roofY - launchY - 0.8));

    // Four symmetric downstage cannon positions firing across stage & audience pit.
    const cannonXs = [-halfW * 0.78, -halfW * 0.26, halfW * 0.26, halfW * 0.78];

    const launch = this.launchAttr.array as Float32Array;
    const vel = this.velAttr.array as Float32Array;
    const spin = this.spinAttr.array as Float32Array;
    const color = this.colorAttr.array as Float32Array;

    for (let i = 0; i < this.capacity; i++) {
      const cIdx = i % cannonXs.length;
      const ox = cannonXs[cIdx] + (rand() - 0.5) * 0.9;
      const oy = launchY + rand() * 0.35;
      const oz = frontZ - 0.4 + (rand() - 0.5) * 0.7;
      const delay = rand() * CONFETTI_LAUNCH_WINDOW_SEC;

      // Spread ribbons out into the audience & over the stage deck with drag-damped arcs.
      const drag = 0.85 + rand() * 0.65;
      const spreadX = (rand() - 0.5) * (halfW * 1.45) + (cIdx < 2 ? -1.4 : 1.4) * rand();
      const spreadZ = 2.0 + rand() * 14.5;
      const upwardV = (maxLift * (0.58 + rand() * 0.52)) * drag;

      const spinX = (rand() - 0.5) * 9.5;
      const spinY = (rand() - 0.5) * 7.5;
      const spinZ = (rand() - 0.5) * 8.0;
      const flutter = 0.14 + rand() * 0.28;

      const pal = CONFETTI_PALETTE_LINEAR[Math.floor(rand() * CONFETTI_PALETTE_LINEAR.length)];
      const shade = 0.85 + rand() * 0.15;
      const sizeM = 0.068 + rand() * 0.044;

      const k = i * 4;
      launch[k] = ox; launch[k + 1] = oy; launch[k + 2] = oz; launch[k + 3] = delay;
      vel[k] = spreadX * drag * 0.55; vel[k + 1] = upwardV; vel[k + 2] = spreadZ * drag * 0.68; vel[k + 3] = drag;
      spin[k] = spinX; spin[k + 1] = spinY; spin[k + 2] = spinZ; spin[k + 3] = flutter;
      color[k] = pal[0] * shade; color[k + 1] = pal[1] * shade; color[k + 2] = pal[2] * shade; color[k + 3] = sizeM;
    }

    this.launchAttr.needsUpdate = true;
    this.velAttr.needsUpdate = true;
    this.spinAttr.needsUpdate = true;
    this.colorAttr.needsUpdate = true;
  }

  /** Immediately suppress confetti submission (`0` draws, `0` triangles). */
  public suppress(): void {
    this.activeInstances = 0;
    this.mesh.geometry.instanceCount = 0;
    this.mesh.visible = false;
    this.mesh.material.uniforms.uIntensity.value = 0;
  }

  /** Zero-allocation per-frame update driven purely by deterministic absolute burst age. */
  public update(input: ConfettiFrameInput): void {
    const tier = input.activeTier ?? this.maxTier;
    this.activeTier = tier;
    const tierCap = Math.min(this.capacity, CONFETTI_CAPACITY_BY_TIER[tier]);
    const cap = input.maxInstances !== undefined
      ? Math.max(0, Math.min(tierCap, Math.floor(input.maxInstances)))
      : tierCap;

    const age = Number.isFinite(input.ageSeconds) ? input.ageSeconds : -1;
    this.lastAgeSeconds = age;
    const active =
      input.enabled &&
      input.allowedInCurrentXrMode &&
      !input.blackout &&
      cap > 0 &&
      age > 0 &&
      age < CONFETTI_BURST_DURATION_SEC;

    if (!active) {
      this.suppress();
      return;
    }

    const u = this.mesh.material.uniforms;
    u.uBurstAge.value = age;
    const power = Math.max(0, Math.min(1.8, input.stagePower));
    (u.uStageLight0.value as THREE.Vector3).set(
      input.primaryR * power,
      input.primaryG * power,
      input.primaryB * power,
    );
    (u.uStageLight1.value as THREE.Vector3).set(
      input.accentR * power * 0.85,
      input.accentG * power * 0.85,
      input.accentB * power * 0.85,
    );
    const amb = Math.max(0, Math.min(0.45, input.ambientGain * 0.24));
    (u.uAmbientLight.value as THREE.Vector3).set(amb, amb, amb);
    u.uIntensity.value = 1.0;

    this.activeInstances = cap;
    this.mesh.geometry.instanceCount = cap;
    this.mesh.visible = true;
  }

  public getStats(): ConfettiStats {
    return {
      tier: this.activeTier,
      capacity: Math.min(this.capacity, CONFETTI_CAPACITY_BY_TIER[this.activeTier]),
      activeInstances: this.mesh.visible ? this.activeInstances : 0,
      submittedTriangles: this.mesh.visible ? this.activeInstances * CONFETTI_TRIANGLES_PER_RIBBON : 0,
      textures: 0,
      emissive: 0,
      ageSeconds: this.lastAgeSeconds,
    };
  }

  public dispose(): void {
    this.suppress();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
