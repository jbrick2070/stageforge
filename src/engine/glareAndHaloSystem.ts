import * as THREE from 'three';
import { withExportRole } from './exportRole';
import { DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL } from './shaders';

/**
 * Bounded instanced optical lens glare & halation corona system (Sprint 2).
 *
 * - Single `InstancedBufferGeometry` quad (2 triangles per emitter, max 256 emitters).
 * - Uses 4 custom instanced attributes (13 floats = 52 B/emitter = 13,312 B at 256 capacity),
 *   skipping unused 16-float instance matrices (saving 16,384 B).
 * - Stereo-safe: derives camera right/up, distance, and ~8% viewport-height projection cap
 *   directly from the active per-eye `viewMatrix` and `projectionMatrix` in GLSL (zero CPU camera reads).
 * - Always tagged `withExportRole('preview')` and fed strictly from `previewMaster`-gated values.
 */

export const GLARE_MAX_CAPACITY = 256;
export const GLARE_STRIDE_FLOATS = 13; // origin(3) + aimCone(4) + colorPower(4) + radiusStyle(2)
export const GLARE_BUFFER_BYTES = GLARE_MAX_CAPACITY * GLARE_STRIDE_FLOATS * 4;

export const GLARE_STYLE_BEAM = 0;
export const GLARE_STYLE_WASH = 1;
export const GLARE_STYLE_TUNGSTEN = 2;
export const GLARE_STYLE_STROBE = 3;

export type GlareStyle =
  | typeof GLARE_STYLE_BEAM
  | typeof GLARE_STYLE_WASH
  | typeof GLARE_STYLE_TUNGSTEN
  | typeof GLARE_STYLE_STROBE;

export interface GlareStats {
  enabled: boolean;
  activeCount: number;
  capacity: number;
  bufferBytes: number;
  addedDraws: 0 | 1;
}

export const GLARE_CORONA_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  uniform float uHeadset;
  attribute vec3 aOrigin;
  attribute vec4 aAimCone;      // xyz = unit aim direction, w = lobe exponent (4.5..22)
  attribute vec4 aColorPower;   // rgb = linear color, w = effective power >= 0
  attribute vec2 aRadiusStyle;  // x = base world radius (m), y = style (0 beam, 1 wash, 2 tungsten, 3 strobe)

  varying vec2 vQuad;
  varying vec3 vColor;
  varying float vGain;
  varying float vOnAxis;
  varying float vStyle;

  void main() {
    // Initialize varyings before any early exit to satisfy strict GLSL ES 3.0 drivers.
    vQuad = position.xy;
    vColor = aColorPower.rgb;
    vGain = 0.0;
    vOnAxis = 0.0;
    vStyle = aRadiusStyle.y;

    float power = aColorPower.w;
    vec3 toEyeRaw = cameraPosition - aOrigin;
    float distSq = dot(toEyeRaw, toEyeRaw);
    if (power <= 0.001 || distSq < 1e-6) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    float dist = sqrt(distSq);
    vec3 toEye = toEyeRaw / dist;
    float nearEyeFade = smoothstep(0.30, 1.00, dist);

    vec3 aim = aAimCone.xyz;
    float aimLen = length(aim);
    vec3 safeAim = aimLen > 1e-4 ? aim / aimLen : toEye;
    float cosTheta = dot(safeAim, toEye);
    float lobeExp = max(1.0, aAimCone.w);
    float onAxis = pow(max(0.0, cosTheta), lobeExp);
    float lensSpill = 0.14 * smoothstep(-0.15, 0.45, cosTheta);
    float angularGain = onAxis + lensSpill;
    float effectiveGain = power * angularGain * nearEyeFade;

    if (effectiveGain < 0.008) {
      gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
      return;
    }

    // Pull corona gently toward eye to prevent lens-bezel z-fighting without leaping past close occluders.
    float forwardBias = min(0.08, dist * 0.04);
    vec3 anchor = aOrigin + toEye * forwardBias;
    vec4 mvCenter = viewMatrix * vec4(anchor, 1.0);
    float eyeDepth = max(0.30, -mvCenter.z);

    // Derive world radius from style curve and cap strictly to ~8% of active eye viewport height
    // using the active eye's projectionMatrix[1][1] (stereo-safe, zero CPU camera state).
    float baseRadius = max(0.04, aRadiusStyle.x);
    float desiredRadius = baseRadius * (0.45 + 1.35 * onAxis) * sqrt(clamp(power, 0.0, 4.0)) * mix(1.0, 1.5, uHeadset);
    float maxViewportRadius = mix(0.08, 0.12, uHeadset) * eyeDepth / max(0.25, abs(projectionMatrix[1][1]));
    float worldRadius = min(desiredRadius, maxViewportRadius);

    // Extract active-eye camera right & up axes directly from viewMatrix.
    vec3 camRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
    vec3 camUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
    vec3 worldPos = anchor + (camRight * position.x + camUp * position.y) * worldRadius;

    vGain = effectiveGain;
    vOnAxis = onAxis;

    vec4 mvPosition = viewMatrix * vec4(worldPos, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

export const GLARE_CORONA_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform float uHeadset;
  varying vec2 vQuad;
  varying vec3 vColor;
  varying float vGain;
  varying float vOnAxis;
  varying float vStyle;

  void main() {
    #include <clipping_planes_fragment>
    if (vGain < 0.008) discard;
    float r2 = dot(vQuad, vQuad);
    if (r2 >= 1.0) discard;
    float r = sqrt(r2);

    // Hot optical core + smooth halation veil (all smoothstep edges strictly increasing).
    float core = 1.45 * exp(-28.0 * r2);
    float haloFade = 1.0 - smoothstep(0.18, 1.0, r);
    float halo = (mix(0.24, 0.32, uHeadset) / (1.0 + pow(mix(4.2, 3.2, uHeadset) * r, 2.4))) * haloFade;

    // Optional six-point iris diffraction star on narrow beam / bright on-axis emitters.
    float star = 0.0;
    if (vOnAxis > 0.05 && r > 1e-4 && vStyle < 1.5) {
      float theta = atan(vQuad.y, vQuad.x);
      float c3 = abs(cos(3.0 * theta));
      star = pow(c3, 18.0) * exp(-5.0 * r) * 0.22 * vOnAxis;
    }

    // Horizontal anamorphic streak restricted to tungsten blinder & strobe bar styles (2 & 3).
    float streak = 0.0;
    if (vStyle >= 1.5) {
      streak = exp(-26.0 * abs(vQuad.y)) * exp(-3.2 * abs(vQuad.x)) * 0.35 * (0.35 + 0.65 * vOnAxis);
    }

    float energy = (core + halo + star + streak) * vGain;
    if (energy < 0.002) discard;

    // Subtle chromatic dispersion fringe (outward red, inward blue, increasing smoothstep bounds).
    float redFringe = 1.0 + 0.10 * smoothstep(0.18, 0.72, r) * vOnAxis;
    float blueFringe = 1.0 + 0.12 * (1.0 - smoothstep(0.15, 0.55, r)) * vOnAxis;
    vec3 tint = vColor * vec3(redFringe, 1.0, blueFringe);

    // Hot center gently desaturates toward white-hot optical core without clipping hue away.
    vec3 hotCore = mix(tint, vec3(max(tint.r, max(tint.g, tint.b))), clamp(core * 0.42, 0.0, 0.65));
    float alpha = clamp(energy, 0.0, 1.0);
    vec3 rgb = energy > 1.0 ? hotCore * energy : hotCore;
    gl_FragColor = vec4(rgb, alpha);
    ${DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL}
  }
`;

export class GlareAndHaloSystem {
  readonly mesh: THREE.Mesh<THREE.InstancedBufferGeometry, THREE.ShaderMaterial>;
  readonly geometry: THREE.InstancedBufferGeometry;
  readonly material: THREE.ShaderMaterial;

  private readonly origins = new Float32Array(GLARE_MAX_CAPACITY * 3);
  private readonly aimCones = new Float32Array(GLARE_MAX_CAPACITY * 4);
  private readonly colorPowers = new Float32Array(GLARE_MAX_CAPACITY * 4);
  private readonly radiusStyles = new Float32Array(GLARE_MAX_CAPACITY * 2);

  private readonly originAttr: THREE.InstancedBufferAttribute;
  private readonly aimConeAttr: THREE.InstancedBufferAttribute;
  private readonly colorPowerAttr: THREE.InstancedBufferAttribute;
  private readonly radiusStyleAttr: THREE.InstancedBufferAttribute;

  private count = 0;
  private enabled = true;
  private disposed = false;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.InstancedBufferGeometry();
    // Single 2-triangle quad in [-1, 1]^2 (vertex positions scaled by worldRadius in shader).
    geo.setAttribute(
      'position',
      new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3),
    );
    geo.setIndex([0, 1, 2, 0, 2, 3]);

    this.originAttr = new THREE.InstancedBufferAttribute(this.origins, 3);
    this.aimConeAttr = new THREE.InstancedBufferAttribute(this.aimCones, 4);
    this.colorPowerAttr = new THREE.InstancedBufferAttribute(this.colorPowers, 4);
    this.radiusStyleAttr = new THREE.InstancedBufferAttribute(this.radiusStyles, 2);

    this.originAttr.setUsage(THREE.DynamicDrawUsage);
    this.aimConeAttr.setUsage(THREE.DynamicDrawUsage);
    this.colorPowerAttr.setUsage(THREE.DynamicDrawUsage);
    this.radiusStyleAttr.setUsage(THREE.DynamicDrawUsage);

    geo.setAttribute('aOrigin', this.originAttr);
    geo.setAttribute('aAimCone', this.aimConeAttr);
    geo.setAttribute('aColorPower', this.colorPowerAttr);
    geo.setAttribute('aRadiusStyle', this.radiusStyleAttr);
    geo.instanceCount = 0;

    const mat = new THREE.ShaderMaterial({
      clipping: true,
      uniforms: { uHeadset: { value: 0 } },
      vertexShader: GLARE_CORONA_VERT,
      fragmentShader: GLARE_CORONA_FRAG,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      toneMapped: true,
    });
    mat.name = 'Optical lens glare coronas';

    const mesh = withExportRole(new THREE.Mesh(geo, mat), 'preview');
    mesh.name = 'Optical lens glare batch';
    mesh.frustumCulled = false;
    mesh.renderOrder = 14;
    mesh.visible = false;
    mesh.userData.noBatch = true;

    this.geometry = geo;
    this.material = mat;
    this.mesh = mesh;
    scene.add(mesh);
  }

  setHeadset(on: boolean): void {
    this.material.uniforms.uHeadset.value = on ? 1 : 0;
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled;
    if (!enabled) {
      this.count = 0;
      this.geometry.instanceCount = 0;
      this.mesh.visible = false;
    }
  }

  beginFrame(): void {
    this.count = 0;
  }

  /**
   * Append one emitter for the current frame. All inputs must already be gated by
   * `previewMaster` and blackout; zero-power emitters are skipped with zero allocations.
   */
  addEmitter(
    ox: number,
    oy: number,
    oz: number,
    ax: number,
    ay: number,
    az: number,
    lobeExponent: number,
    r: number,
    g: number,
    b: number,
    power: number,
    baseRadiusM: number,
    style: GlareStyle,
  ): boolean {
    if (!this.enabled || this.disposed || this.count >= GLARE_MAX_CAPACITY) return false;
    if (!Number.isFinite(power) || power <= 0.004) return false;
    const i = this.count;
    const o3 = i * 3;
    this.origins[o3] = ox;
    this.origins[o3 + 1] = oy;
    this.origins[o3 + 2] = oz;

    const o4 = i * 4;
    this.aimCones[o4] = ax;
    this.aimCones[o4 + 1] = ay;
    this.aimCones[o4 + 2] = az;
    this.aimCones[o4 + 3] = lobeExponent;

    this.colorPowers[o4] = Math.max(0, r);
    this.colorPowers[o4 + 1] = Math.max(0, g);
    this.colorPowers[o4 + 2] = Math.max(0, b);
    this.colorPowers[o4 + 3] = power;

    const o2 = i * 2;
    this.radiusStyles[o2] = baseRadiusM;
    this.radiusStyles[o2 + 1] = style;

    this.count = i + 1;
    return true;
  }

  /** Finalize the current frame. Forces strict darkness when blackout is active or count is 0. */
  finishFrame(blackout: boolean): void {
    if (this.disposed) return;
    if (!this.enabled || blackout || this.count === 0) {
      this.count = 0;
      this.geometry.instanceCount = 0;
      this.mesh.visible = false;
      return;
    }
    this.geometry.instanceCount = this.count;
    this.originAttr.needsUpdate = true;
    this.aimConeAttr.needsUpdate = true;
    this.colorPowerAttr.needsUpdate = true;
    this.radiusStyleAttr.needsUpdate = true;
    this.mesh.visible = true;
  }

  onContextRestored(): void {
    if (this.disposed) return;
    this.originAttr.needsUpdate = true;
    this.aimConeAttr.needsUpdate = true;
    this.colorPowerAttr.needsUpdate = true;
    this.radiusStyleAttr.needsUpdate = true;
    this.material.needsUpdate = true;
  }

  getStats(): GlareStats {
    const activeCount = this.mesh.visible ? this.count : 0;
    return {
      enabled: this.enabled,
      activeCount,
      capacity: GLARE_MAX_CAPACITY,
      bufferBytes: GLARE_BUFFER_BYTES,
      addedDraws: activeCount > 0 ? 1 : 0,
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.mesh.removeFromParent();
    this.geometry.dispose();
    this.material.dispose();
  }
}
