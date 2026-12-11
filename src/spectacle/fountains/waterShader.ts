import * as THREE from 'three';
import {
  createEmitterBaseUniforms,
  EMITTER_BASE_PARS_GLSL,
  EMITTER_FADE_BLOCK_GLSL,
} from '../core/emitterDepthHook';
import { VALVE_TEX_ROWS, VALVE_TEX_WIDTH } from './fountainPatterns';

/**
 * Wave F2 dancing-water shaders (lazy chunk). Ballistic jets read the valve-lag texture at EMISSION time
 * `H_eff(now − age)` per span, so height changes travel up the stream; droplets break up analytically near the apex;
 * mist drifts with a closed-form density envelope (`emitter` depth-FX kind); underwater RGBW fixture cones are short
 * additive volumes. Light comes from compact uniform arrays — 0 `THREE.Light`s (`FL12`) — and every output is scaled by
 * the governed room gain `uRoomGain` (`FL5`). VIRTUAL PREVIEW ONLY — not a valve-control system.
 */

export const WATER_LIGHT_SLOTS = 32;
export const JET_SPANS_DESKTOP = 24;
export const JET_SPANS_XR = 8;
export const GRAVITY = 9.81;

export interface WaterLightUniforms {
  uWaterLightPos: THREE.IUniform<THREE.Vector3[]>;
  uWaterLightDir: THREE.IUniform<THREE.Vector3[]>;
  uWaterLightColor: THREE.IUniform<THREE.Vector3[]>;
  /** x: cos(inner), y: cos(outer), z: range (m), w: enabled. */
  uWaterLightCone: THREE.IUniform<THREE.Vector4[]>;
}

export function createWaterLightUniforms(): WaterLightUniforms {
  const vec3s = () => Array.from({ length: WATER_LIGHT_SLOTS }, () => new THREE.Vector3());
  return {
    uWaterLightPos: { value: vec3s() },
    uWaterLightDir: { value: vec3s().map((v) => v.set(0, 1, 0)) },
    uWaterLightColor: { value: vec3s() },
    uWaterLightCone: { value: Array.from({ length: WATER_LIGHT_SLOTS }, () => new THREE.Vector4(1, 1, 1, 0)) },
  };
}

const LIGHT_PARS = /* glsl */ `
uniform vec3 uWaterLightPos[${WATER_LIGHT_SLOTS}];
uniform vec3 uWaterLightDir[${WATER_LIGHT_SLOTS}];
uniform vec3 uWaterLightColor[${WATER_LIGHT_SLOTS}];
uniform vec4 uWaterLightCone[${WATER_LIGHT_SLOTS}];
vec3 sfWaterLight(int i, vec3 p) {
  vec4 cone = uWaterLightCone[i];
  if (cone.w < 0.5) return vec3(0.0);
  vec3 d = p - uWaterLightPos[i];
  float dist = length(d);
  float c = dot(uWaterLightDir[i], d / max(dist, 1e-4));
  float spot = smoothstep(cone.y, cone.x, c);
  float fall = 1.0 / (1.0 + dist * dist / max(cone.z * cone.z, 0.25));
  return uWaterLightColor[i] * spot * fall;
}
vec3 sfWaterLights(vec3 p, vec4 idx, int count) {
  vec3 sum = vec3(0.0);
  for (int k = 0; k < 4; k++) {
    if (k >= count) break;
    float f = idx[k];
    if (f < -0.5) continue;
    sum += sfWaterLight(int(f + 0.5), p);
  }
  return sum;
}
`;

const VALVE_PARS = /* glsl */ `
uniform sampler2D uValveTex;
uniform vec4 uValveGrid;
vec4 sfValve(float row, float axisMs) {
  float col = clamp((axisMs - uValveGrid.x) / uValveGrid.y, 0.0, ${(VALVE_TEX_WIDTH - 1).toFixed(1)});
  float c0 = floor(col);
  float c1 = min(c0 + 1.0, ${(VALVE_TEX_WIDTH - 1).toFixed(1)});
  float v = (row + 0.5) / ${VALVE_TEX_ROWS.toFixed(1)};
  vec4 a = texture2D(uValveTex, vec2((c0 + 0.5) / ${VALVE_TEX_WIDTH.toFixed(1)}, v));
  vec4 b = texture2D(uValveTex, vec2((c1 + 0.5) / ${VALVE_TEX_WIDTH.toFixed(1)}, v));
  return mix(a, b, col - c0);
}
vec3 sfParcel(vec3 p0, vec4 valve, float age, float shooter) {
  float h = max(valve.x, 0.0);
  float vz = sqrt(2.0 * ${GRAVITY.toFixed(2)} * h);
  float vh = shooter > 0.5 ? 0.0 : vz / max(tan(valve.w), 0.18);
  vec3 dirH = vec3(sin(valve.z), 0.0, cos(valve.z));
  return p0 + dirH * (vh * age) + vec3(0.0, vz * age - 0.5 * ${GRAVITY.toFixed(2)} * age * age, 0.0);
}
float sfFlight(float h) { return 2.0 * sqrt(2.0 * max(h, 0.0) / ${GRAVITY.toFixed(2)}); }
`;

const JET_VERTEX = /* glsl */ `
${VALVE_PARS}
${LIGHT_PARS}
attribute float aSpan;
attribute float aSide;
attribute vec4 iJet;
attribute vec4 iJetParams;
attribute vec4 iJetLights;
varying vec3 vColor;
varying float vAlpha;
varying float vRib;
void main() {
  float tMap = iJetParams.x;
  float age = aSpan * tMap;
  vec4 valve = sfValve(iJet.w, uValveGrid.z - age * 1000.0);
  float tf = sfFlight(valve.x);
  float alive = step(0.02, valve.x) * step(age, tf) * step(0.001, tMap);
  float a = min(age, tf);
  vec3 p = sfParcel(iJet.xyz, valve, a, iJetParams.y);
  vec3 p2 = sfParcel(iJet.xyz, valve, a + max(tf, 0.05) * 0.02, iJetParams.y);
  vec3 tangent = p2 - p;
  tangent = length(tangent) > 1e-6 ? normalize(tangent) : vec3(0.0, 1.0, 0.0);
  vec3 side = cross(tangent, cameraPosition - p);
  side = length(side) > 1e-6 ? normalize(side) : vec3(1.0, 0.0, 0.0);
  float life = a / max(tf, 1e-3);
  float width = iJetParams.z * (0.045 + 0.012 * sqrt(max(valve.x, 0.0))) * (1.0 + 1.8 * smoothstep(0.35, 1.0, life));
  vec3 pos = p + side * (aSide * width);
  vRib = aSide;
  vAlpha = alive * clamp(valve.y, 0.0, 1.0) * (1.0 - 0.65 * smoothstep(0.55, 1.0, life));
  vColor = vec3(0.05, 0.07, 0.085) + sfWaterLights(pos, iJetLights, 4) * (1.25 - 0.5 * life);
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
}
`;

const JET_FRAGMENT = /* glsl */ `
uniform float uRoomGain;
varying vec3 vColor;
varying float vAlpha;
varying float vRib;
void main() {
  if (vAlpha < 0.002) discard;
  float core = 1.0 - vRib * vRib;
  float a = clamp(vAlpha * (0.35 + 0.65 * core) * uRoomGain, 0.0, 1.0);
  gl_FragColor = vec4(vColor * (0.7 + 0.6 * core), a);
}
`;

const DROPLET_VERTEX = /* glsl */ `
${VALVE_PARS}
${LIGHT_PARS}
uniform float uDropSize;
attribute vec4 iDropJet;
attribute vec4 iDropParams;
attribute vec4 iDropLights;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vQuad;
void main() {
  vQuad = position.xy;
  float period = max(iDropParams.w, 0.25);
  float nowS = uValveGrid.z / 1000.0;
  float shift = iDropParams.x * period;
  float teS = floor((nowS + shift) / period) * period - shift;
  float age = nowS - teS;
  vec4 valve = sfValve(iDropJet.w, teS * 1000.0);
  float tf = sfFlight(valve.x);
  float breakup = smoothstep(0.32 * tf, 0.5 * tf, age);
  float alive = step(0.05, valve.x) * step(0.36 * tf, age) * step(age, tf * 1.04);
  vec3 p = sfParcel(iDropJet.xyz, valve, age, iDropParams.z);
  vec3 scatter = (vec3(fract(iDropParams.x * 13.7), fract(iDropParams.x * 7.31), fract(iDropParams.x * 3.17)) - 0.5);
  p += scatter * (0.35 + 0.08 * sqrt(max(valve.x, 0.0))) * breakup * (age - 0.32 * tf);
  vec3 toCam = normalize(cameraPosition - p);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam) + vec3(1e-5, 0.0, 0.0));
  vec3 up = cross(toCam, right);
  float size = uDropSize * (0.6 + 0.8 * fract(iDropParams.x * 5.13));
  vec3 pos = p + (right * position.x + up * position.y) * size * alive;
  vAlpha = alive * breakup * clamp(valve.y, 0.0, 1.0);
  vColor = vec3(0.06, 0.08, 0.1) + sfWaterLights(pos, iDropLights, 4);
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
}
`;

const DROPLET_FRAGMENT = /* glsl */ `
uniform float uRoomGain;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vQuad;
void main() {
  float r = dot(vQuad, vQuad);
  if (vAlpha < 0.002 || r > 1.0) discard;
  float a = clamp(vAlpha * (1.0 - r) * uRoomGain * 0.85, 0.0, 1.0);
  gl_FragColor = vec4(vColor * 1.4, a);
}
`;

const MIST_VERTEX = /* glsl */ `
${VALVE_PARS}
${LIGHT_PARS}
attribute vec4 iMist;
attribute vec4 iMistParams;
attribute vec4 iMistLights;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vQuad;
varying vec3 vWorld;
varying float vSeed;
void main() {
  vQuad = position.xy;
  vSeed = iMistParams.x;
  float life = max(iMistParams.y, 0.5);
  float nowS = uValveGrid.z / 1000.0;
  float age = mod(nowS + iMistParams.x * life, life);
  float k = age / life;
  vec4 valve = sfValve(iMistParams.w, uValveGrid.z);
  float ang = iMistParams.x * 6.2831853;
  vec3 drift = vec3(cos(ang) * 0.35, iMistParams.z, sin(ang) * 0.35) * age;
  vec3 c = iMist.xyz + drift;
  float size = iMist.w * (0.6 + 0.9 * k);
  vec3 toCam = normalize(cameraPosition - c);
  vec3 right = normalize(cross(vec3(0.0, 1.0, 0.0), toCam) + vec3(1e-5, 0.0, 0.0));
  vec3 up = cross(toCam, right);
  vec3 pos = c + (right * position.x + up * position.y) * size;
  vWorld = pos;
  vAlpha = sin(3.14159265 * k) * clamp(valve.y, 0.0, 1.0) * step(0.02, valve.x);
  vColor = vec3(0.07, 0.085, 0.1) + sfWaterLights(c, iMistLights, 2) * 0.8;
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
}
`;

const MIST_FRAGMENT = /* glsl */ `
${EMITTER_BASE_PARS_GLSL}
uniform sampler2D uNoise;
uniform float uRoomGain;
varying vec3 vColor;
varying float vAlpha;
varying vec2 vQuad;
varying vec3 vWorld;
varying float vSeed;
void main() {
  float sfPlaneDist = vWorld.y - uSfEmitterPlaneY;
  ${EMITTER_FADE_BLOCK_GLSL}
  float r = dot(vQuad, vQuad);
  if (vAlpha < 0.002 || r > 1.0) discard;
  float n = texture2D(uNoise, vQuad * 0.25 + vec2(vSeed, vSeed * 0.37)).g;
  float density = (1.0 - r) * (1.0 - r) * (0.4 + 0.9 * n);
  float a = clamp(density * vAlpha * 0.35 * uRoomGain * sfEmitterSoft, 0.0, 1.0);
  gl_FragColor = vec4(vColor * 1.2, a);
}
`;

const CONE_VERTEX = /* glsl */ `
attribute vec4 iConePos;
attribute vec4 iConeDir;
attribute vec4 iConeColor;
varying vec4 vColor;
varying float vAlong;
void main() {
  vColor = iConeColor;
  vAlong = position.z;
  if (iConeColor.a < 0.001) {
    gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
    return;
  }
  vec3 d = normalize(iConeDir.xyz);
  vec3 helper = abs(d.y) > 0.95 ? vec3(1.0, 0.0, 0.0) : vec3(0.0, 1.0, 0.0);
  vec3 u = normalize(cross(helper, d));
  vec3 v = cross(d, u);
  vec3 local = d * position.z + (u * position.x + v * position.y) * (iConeDir.w * position.z);
  vec3 pos = iConePos.xyz + local * iConePos.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
}
`;

const CONE_FRAGMENT = /* glsl */ `
uniform float uRoomGain;
varying vec4 vColor;
varying float vAlong;
void main() {
  float fade = pow(clamp(1.0 - vAlong, 0.0, 1.0), 1.5);
  float a = clamp(vColor.a * fade * uRoomGain * 0.55, 0.0, 1.0);
  gl_FragColor = vec4(vColor.rgb, a);
}
`;

function waterMaterial(
  name: string, vertexShader: string, fragmentShader: string, uniforms: Record<string, THREE.IUniform>,
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    name,
    uniforms,
    vertexShader,
    fragmentShader,
    blending: THREE.AdditiveBlending,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    forceSinglePass: true,
    toneMapped: false,
  });
}

export interface WaterShaderShared {
  valve: THREE.Texture;
  noise: THREE.Texture | null;
  lights: WaterLightUniforms;
  valveGrid: THREE.IUniform<THREE.Vector4>;
  roomGain: THREE.IUniform<number>;
}

/** Ballistic jets (desktop + XR-lite pools share this one material/program). */
export function createJetMaterial(shared: WaterShaderShared): THREE.ShaderMaterial {
  return waterMaterial('stageforge-fountain-jets', JET_VERTEX, JET_FRAGMENT, {
    uValveTex: { value: shared.valve }, uValveGrid: shared.valveGrid, uRoomGain: shared.roomGain, ...shared.lights,
  });
}

export function createDropletMaterial(shared: WaterShaderShared): THREE.ShaderMaterial {
  return waterMaterial('stageforge-fountain-droplets', DROPLET_VERTEX, DROPLET_FRAGMENT, {
    uValveTex: { value: shared.valve }, uValveGrid: shared.valveGrid, uRoomGain: shared.roomGain, uDropSize: { value: 0.035 }, ...shared.lights,
  });
}

/** Mist (`emitter` depth-FX kind: 0.25 m soft depth against the water plane / scenery; analytic plane fallback). */
export function createMistMaterial(shared: WaterShaderShared, planeY = 0): THREE.ShaderMaterial {
  const material = waterMaterial('stageforge-fountain-mist', MIST_VERTEX, MIST_FRAGMENT, {
    uValveTex: { value: shared.valve }, uValveGrid: shared.valveGrid, uRoomGain: shared.roomGain, uNoise: { value: shared.noise },
    ...shared.lights, ...createEmitterBaseUniforms(planeY),
  });
  material.userData.sfDepthFxKind = 'emitter';
  return material;
}

export function createConeMaterial(shared: WaterShaderShared): THREE.ShaderMaterial {
  return waterMaterial('stageforge-fountain-cones', CONE_VERTEX, CONE_FRAGMENT, { uRoomGain: shared.roomGain });
}

function instanced(geometry: THREE.InstancedBufferGeometry, names: string[], maxInstances: number): THREE.InstancedBufferGeometry {
  for (const name of names) {
    const attr = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, maxInstances) * 4), 4);
    attr.setUsage(THREE.DynamicDrawUsage);
    geometry.setAttribute(name, attr);
  }
  geometry.instanceCount = 0;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return geometry;
}

/** Camera-facing ribbon with `spans` segments (`2 × spans` triangles per jet). */
export function createJetGeometry(spans: number, maxJets: number): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  const verts = (spans + 1) * 2;
  const pos = new Float32Array(verts * 3);
  const span = new Float32Array(verts);
  const side = new Float32Array(verts);
  for (let k = 0; k <= spans; k++) {
    for (let s = 0; s < 2; s++) {
      const v = k * 2 + s;
      span[v] = k / spans;
      side[v] = s === 0 ? -1 : 1;
    }
  }
  const index: number[] = [];
  for (let k = 0; k < spans; k++) {
    const a = k * 2;
    index.push(a, a + 1, a + 3, a, a + 3, a + 2);
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geometry.setAttribute('aSpan', new THREE.BufferAttribute(span, 1));
  geometry.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
  geometry.setIndex(index);
  return instanced(geometry, ['iJet', 'iJetParams', 'iJetLights'], maxJets);
}

function quadGeometry(): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);
  return geometry;
}

export function createDropletGeometry(maxDroplets: number): THREE.InstancedBufferGeometry {
  return instanced(quadGeometry(), ['iDropJet', 'iDropParams', 'iDropLights'], maxDroplets);
}

export function createMistGeometry(maxPuffs: number): THREE.InstancedBufferGeometry {
  return instanced(quadGeometry(), ['iMist', 'iMistParams', 'iMistLights'], maxPuffs);
}

/** Open cone of `segments` side triangles (apex at the fixture lens, unit length along +Z). */
export function createConeGeometry(segments: number, maxCones: number): THREE.InstancedBufferGeometry {
  const geometry = new THREE.InstancedBufferGeometry();
  const pos: number[] = [0, 0, 0];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pos.push(Math.cos(a), Math.sin(a), 1);
  }
  const index: number[] = [];
  for (let i = 0; i < segments; i++) index.push(0, 1 + i, 1 + ((i + 1) % segments));
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  geometry.setIndex(index);
  return instanced(geometry, ['iConePos', 'iConeDir', 'iConeColor'], maxCones);
}
