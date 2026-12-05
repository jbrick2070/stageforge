import * as THREE from 'three';
import {
  DANCE,
  packCrowdDancerCode,
  type CrowdDanceFrame,
  type CrowdDancer,
} from '../data/crowdDance';

const f = (value: number) => Number.isInteger(value) ? value.toFixed(1) : String(value);
const DANCE_GLSL = /* glsl */ `
attribute vec4 crowdDancer;
uniform vec4 uCrowdDance;
uniform vec2 uCrowdBlend;
uniform vec4 uCrowdPattern;
uniform vec4 uCrowdBands;

float crowdDancePulse(float beat, float period, float width) {
  float distanceFromBeat = abs(fract(beat / period + 0.5) - 0.5) * period;
  return 1.0 - smoothstep(0.0, width, distanceFromBeat);
}

vec3 crowdMotion(vec2 dancerXZ) {
  float drive = abs(crowdDancer.z) * uCrowdBlend.x;
  if (drive == 0.0) return vec3(0.0);
  float code = floor(crowdDancer.x + 0.5);
  float swaySign = code >= 36.0 ? -1.0 : 1.0;
  float rem0 = mod(code, 36.0);
  float rhythm = floor(rem0 / 12.0);
  float rem1 = mod(rem0, 12.0);
  float band = floor(rem1 / 4.0);
  float style = mod(rem1, 4.0);

  float music = uCrowdBlend.y;
  float swayScale = ${f(DANCE.sway)} * (style == 1.0 ? 1.0 : ${f(DANCE.otherSway)});
  float nodScale = ${f(DANCE.nod)} * (style == 3.0 ? 1.0 : ${f(DANCE.otherNod)});
  float idlePhase = (uCrowdDance.w + crowdDancer.w) * ${f(Math.PI * 2)};
  if (music <= 0.0) return vec3(sin(idlePhase) * swayScale, cos(idlePhase) * nodScale, 0.0) * drive;

  float organicW = uCrowdPattern.x;
  float waveLrW = uCrowdPattern.y;
  float rippleW = uCrowdPattern.z;
  float spatialFreq = uCrowdPattern.w;
  float uniqueW = clamp(organicW + (waveLrW + rippleW) * 0.55, 0.0, 1.0);

  float radialDist = length(vec2(dancerXZ.x, dancerXZ.y - uCrowdBands.w));
  float spatialDelay = (dancerXZ.x * waveLrW + radialDist * rippleW) * spatialFreq;
  float beat = uCrowdDance.x - crowdDancer.y * uCrowdDance.y - spatialDelay;
  float energy = uCrowdDance.z;

  float avgBand = (uCrowdBands.x + uCrowdBands.y + uCrowdBands.z) / 3.0;
  float bandLevel = band < 0.5 ? uCrowdBands.x : band < 1.5 ? uCrowdBands.y : uCrowdBands.z;
  float bandScale = clamp(1.0 + (bandLevel - avgBand) * 0.85 * uniqueW, 0.55, 1.45);
  float bandHopBias = 1.0 + (band < 0.5 ? 0.12 : band > 1.5 ? -0.06 : 0.0) * uniqueW;
  float bandSwayBias = 1.0 + (band > 0.5 && band < 1.5 ? 0.28 : band < 0.5 ? -0.08 : 0.08) * uniqueW;
  float bandNodBias = 1.0 + (band > 1.5 ? 0.34 : band > 0.5 ? 0.10 : 0.0) * uniqueW;

  float pulse1 = crowdDancePulse(beat, 1.0, ${f(DANCE.beatWidth)});
  float pulse2 = crowdDancePulse(beat, 0.5, ${f(DANCE.doubleBeatWidth)}) * 0.78 + pulse1 * 0.22;
  float pulseHalf = crowdDancePulse(beat, 2.0, ${f(DANCE.beatWidth)});
  float rhythmSplit = clamp(organicW + (waveLrW + rippleW) * 0.35, 0.0, 1.0);
  float targetPulse = rhythm > 0.5 && rhythm < 1.5 ? pulse2 : rhythm > 1.5 ? pulseHalf : pulse1;
  float beatPulse = mix(pulse1, targetPulse, rhythmSplit);
  float waveCrest = 1.0 + 0.16 * (waveLrW + rippleW) * pulse1;

  float swayDir = mix(1.0, swaySign, uniqueW);
  float halfSwayGain = 1.0 + (rhythm > 1.5 ? 0.22 : 0.0) * rhythmSplit;
  float swayFreq = mix(0.5, rhythm > 1.5 ? 0.25 : 0.5, rhythmSplit);
  float phase = (beat * swayFreq + crowdDancer.w) * ${f(Math.PI * 2)};
  float sway = sin(phase) * swayDir * bandScale * bandSwayBias * halfSwayGain;
  float nod = beatPulse * bandScale * bandNodBias;
  if (music < 1.0) {
    float motionMix = smoothstep(0.0, 1.0, music);
    sway = mix(sin(idlePhase), sway, motionMix);
    nod = mix(cos(idlePhase), nod, motionMix);
  }
  float hop = 0.0;
  if (crowdDancer.z > 0.0 && energy > ${f(DANCE.bounceStart)}) {
    float bounce = smoothstep(${f(DANCE.bounceStart)}, ${f(DANCE.bounceFull)}, energy);
    float jump = smoothstep(0.0, ${f(DANCE.jumpBlend)}, energy - ${f(DANCE.jumpStart)}
      - crowdDancer.w * ${f(DANCE.jumpVariation)} + (style == 2.0 ? ${f(DANCE.jumperBoost)} : 0.0));
    float bounceStyle = style == 0.0 ? ${f(DANCE.bounceStyles[0])} : style == 2.0 ? ${f(DANCE.bounceStyles[2])} : ${f(DANCE.bounceStyles[1])};
    hop = (${f(DANCE.bounceM)} * bounce * bounceStyle * (1.0 - jump * ${f(DANCE.jumpBounceReduction)}) * beatPulse
      + ${f(DANCE.jumpM)} * jump * crowdDancePulse(beat, 4.0, ${f(DANCE.barWidth)}))
      * bandScale * bandHopBias * waveCrest;
  }
  return vec3(sway * swayScale, nod * nodScale, hop * music) * drive;
}
`;

export class CrowdDanceUniforms {
  private readonly uCrowdDance = { value: new THREE.Vector4() };
  private readonly uCrowdBlend = { value: new THREE.Vector2() };
  private readonly uCrowdPattern = { value: new THREE.Vector4() };
  private readonly uCrowdBands = { value: new THREE.Vector4() };

  update(frame: CrowdDanceFrame) {
    this.uCrowdDance.value.set(frame.barBeat, frame.beatsPerMs, frame.energy, frame.idleCycle);
    this.uCrowdBlend.value.set(frame.strength, frame.musicMix);
    const p = frame.pattern;
    if (p) {
      this.uCrowdPattern.value.set(p.organicWeight, p.waveLrWeight, p.rippleWeight, p.spatialFreq);
      this.uCrowdBands.value.set(p.low, p.mid, p.high, p.stageFrontZ);
    } else {
      this.uCrowdPattern.value.set(0, 0, 0, 0);
      this.uCrowdBands.value.set(frame.energy, frame.energy, frame.energy, 0);
    }
  }

  bind(material: THREE.Material) {
    const compile = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      shader.uniforms.uCrowdDance = this.uCrowdDance;
      shader.uniforms.uCrowdBlend = this.uCrowdBlend;
      shader.uniforms.uCrowdPattern = this.uCrowdPattern;
      shader.uniforms.uCrowdBands = this.uCrowdBands;
      // Match the pose shear with its inverse transpose for normals. Apply motion after morphing.
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${DANCE_GLSL}`)
        .replace('#include <batching_vertex>', `#include <batching_vertex>
          vec3 dance = crowdMotion(instanceMatrix[3].xz);
          float dancerScaleY = max(length(instanceMatrix[1].xyz), 0.001);
          float dancePivot = crowdDancer.z < 0.0 ? ${f(DANCE.seatedPivotM)} / dancerScaleY : 0.0;`)
        .replace('#include <defaultnormal_vertex>', `
          float leanSlope = crowdDancer.z >= 0.0 || position.y > dancePivot ? 1.0 : 0.0;
          objectNormal.y -= leanSlope * dot(dance.xy, objectNormal.xz);
          #ifdef USE_TANGENT
            objectTangent.xz += leanSlope * dance.xy * objectTangent.y;
          #endif
          #include <defaultnormal_vertex>`)
        .replace('#include <project_vertex>', `
          float leanHeight = crowdDancer.z < 0.0 ? max(0.0, transformed.y - dancePivot) : transformed.y;
          transformed.xz += dance.xy * leanHeight;
          transformed.y += dance.z / dancerScaleY;
          #include <project_vertex>`);
    };
    material.customProgramCacheKey = () => `${key}|crowd-dance-v2`;
  }
}

export function crowdDanceAttribute(capacity: number) {
  return new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
}

export function writeCrowdDancer(attribute: THREE.InstancedBufferAttribute, index: number, dancer: CrowdDancer) {
  attribute.setXYZW(index, packCrowdDancerCode(dancer), dancer.offsetMs, dancer.drive, dancer.variation);
}

// Three derives instance bounds from the uploaded rest transforms.
export function expandCrowdDanceBounds(mesh: THREE.InstancedMesh) {
  if (!mesh.boundingBox) mesh.computeBoundingBox();
  const box = mesh.boundingBox!;
  box.min.x -= 0.06;
  box.min.z -= 0.06;
  box.max.x += 0.06;
  box.max.z += 0.06;
  box.max.y += (DANCE.jumpM + DANCE.bounceM) * (1 + DANCE.frontBoost) * 1.9;
  mesh.boundingSphere = box.getBoundingSphere(mesh.boundingSphere ?? new THREE.Sphere());
}
