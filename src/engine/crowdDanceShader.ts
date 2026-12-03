import * as THREE from 'three';
import { DANCE, type CrowdDanceFrame, type CrowdDancer } from '../data/crowdDance';

const f = (value: number) => Number.isInteger(value) ? value.toFixed(1) : String(value);
const DANCE_GLSL = /* glsl */ `
attribute vec4 crowdDancer;
uniform vec4 uCrowdDance;
uniform vec2 uCrowdBlend;

float crowdDancePulse(float beat, float period, float width) {
  float distanceFromBeat = abs(fract(beat / period + 0.5) - 0.5) * period;
  return 1.0 - smoothstep(0.0, width, distanceFromBeat);
}

vec3 crowdMotion() {
  float drive = abs(crowdDancer.z) * uCrowdBlend.x;
  if (drive == 0.0) return vec3(0.0);
  float style = crowdDancer.x;
  float music = uCrowdBlend.y;
  float swayScale = ${f(DANCE.sway)} * (style == 1.0 ? 1.0 : ${f(DANCE.otherSway)});
  float nodScale = ${f(DANCE.nod)} * (style == 3.0 ? 1.0 : ${f(DANCE.otherNod)});
  float idlePhase = (uCrowdDance.w + crowdDancer.w) * ${f(Math.PI * 2)};
  if (music <= 0.0) return vec3(sin(idlePhase) * swayScale, cos(idlePhase) * nodScale, 0.0) * drive;

  float beat = uCrowdDance.x - crowdDancer.y * uCrowdDance.y;
  float energy = uCrowdDance.z;
  float phase = (beat * 0.5 + crowdDancer.w) * ${f(Math.PI * 2)};
  float beatPulse = crowdDancePulse(beat, 1.0, ${f(DANCE.beatWidth)});
  float sway = sin(phase);
  float nod = beatPulse;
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
    hop = ${f(DANCE.bounceM)} * bounce * bounceStyle * (1.0 - jump * ${f(DANCE.jumpBounceReduction)}) * beatPulse
      + ${f(DANCE.jumpM)} * jump * crowdDancePulse(beat, 4.0, ${f(DANCE.barWidth)});
  }
  return vec3(sway * swayScale, nod * nodScale, hop * music) * drive;
}
`;

export class CrowdDanceUniforms {
  private readonly uCrowdDance = { value: new THREE.Vector4() };
  private readonly uCrowdBlend = { value: new THREE.Vector2() };

  update(frame: CrowdDanceFrame) {
    this.uCrowdDance.value.set(frame.barBeat, frame.beatsPerMs, frame.energy, frame.idleCycle);
    this.uCrowdBlend.value.set(frame.strength, frame.musicMix);
  }

  bind(material: THREE.Material) {
    const compile = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      shader.uniforms.uCrowdDance = this.uCrowdDance;
      shader.uniforms.uCrowdBlend = this.uCrowdBlend;
      // Match the pose shear with its inverse transpose for normals. Apply motion after morphing.
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${DANCE_GLSL}`)
        .replace('#include <batching_vertex>', `#include <batching_vertex>
          vec3 dance = crowdMotion();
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
  attribute.setXYZW(index, dancer.style, dancer.offsetMs, dancer.drive, dancer.variation);
}

// Three derives instance bounds from the uploaded rest transforms.
export function expandCrowdDanceBounds(mesh: THREE.InstancedMesh) {
  if (!mesh.boundingBox) mesh.computeBoundingBox();
  const box = mesh.boundingBox!;
  box.min.x -= 0.04;
  box.min.z -= 0.04;
  box.max.x += 0.04;
  box.max.z += 0.04;
  box.max.y += (DANCE.jumpM + DANCE.bounceM) * (1 + DANCE.frontBoost);
  mesh.boundingSphere = box.getBoundingSphere(mesh.boundingSphere ?? new THREE.Sphere());
}
