import * as THREE from 'three';
import {
  DANCE,
  packCrowdDancerCode,
  type CrowdDanceFrame,
  type CrowdDancer,
} from '../data/crowdDance';
import { applyAtomicShaderPatch, registerShaderHook } from './shaderHookRegistry';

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

  float organicTimeSpread = crowdDancer.y * uCrowdDance.y * 2.5 * organicW;
  float bandBounceShift = (band > 1.5 ? 0.44 : band > 0.5 ? 0.22 : 0.0) * organicW;
  float bounceBeat = beat - organicTimeSpread - bandBounceShift;

  float pulse1 = crowdDancePulse(beat, 1.0, ${f(DANCE.beatWidth)});
  float pulse2 = crowdDancePulse(beat, 0.5, ${f(DANCE.doubleBeatWidth)}) * 0.78 + pulse1 * 0.22;
  float pulseHalf = crowdDancePulse(beat, 2.0, ${f(DANCE.beatWidth)});
  float rhythmSplit = clamp(organicW + (waveLrW + rippleW) * 0.35, 0.0, 1.0);
  float targetPulse = rhythm > 0.5 && rhythm < 1.5 ? pulse2 : rhythm > 1.5 ? pulseHalf : pulse1;
  float beatPulse = mix(pulse1, targetPulse, rhythmSplit);

  float hopPulse1 = crowdDancePulse(bounceBeat, 1.0, ${f(DANCE.beatWidth)});
  float hopPulse2 = crowdDancePulse(bounceBeat, 0.5, ${f(DANCE.doubleBeatWidth)}) * 0.78 + hopPulse1 * 0.22;
  float hopPulseHalf = crowdDancePulse(bounceBeat, 2.0, ${f(DANCE.beatWidth)});
  float hopTargetPulse = rhythm > 0.5 && rhythm < 1.5 ? hopPulse2 : rhythm > 1.5 ? hopPulseHalf : hopPulse1;
  float hopBeatPulse = mix(hopPulse1, hopTargetPulse, rhythmSplit);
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
  float effectiveJumpEnergy = clamp(energy + (bandLevel - energy) * 0.55 * organicW, 0.0, 1.0);
  if (crowdDancer.z > 0.0 && max(energy, effectiveJumpEnergy) > ${f(DANCE.bounceStart)}) {
    float jumpSlot = band < 0.5
      ? (crowdDancer.w < 0.5 ? 0.0 : 2.0)
      : band < 1.5
        ? (crowdDancer.w < 0.5 ? 1.0 : 3.0)
        : mod(floor(crowdDancer.w * 4.0), 4.0) + 0.5;
    float pocketShift = sin(dancerXZ.x * 0.43 + dancerXZ.y * 0.31) * 0.16;
    float jumpJitter = (crowdDancer.w - 0.5) * 0.42;
    float jumpBeat = beat - organicTimeSpread - (jumpSlot + jumpJitter + pocketShift) * organicW;
    float jumpPeriod = mix(4.0, band > 1.5 ? 2.0 : 4.0, organicW);
    float jumpWidth = mix(${f(DANCE.barWidth)}, band > 1.5 ? 0.42 : 0.52, organicW);
    float bounce = smoothstep(${f(DANCE.bounceStart)}, ${f(DANCE.bounceFull)}, energy);
    float jump = smoothstep(0.0, ${f(DANCE.jumpBlend)}, effectiveJumpEnergy - ${f(DANCE.jumpStart)}
      - crowdDancer.w * ${f(DANCE.jumpVariation)} + (style == 2.0 ? ${f(DANCE.jumperBoost)} : 0.0));
    float bounceStyle = style == 0.0 ? ${f(DANCE.bounceStyles[0])} : style == 2.0 ? ${f(DANCE.bounceStyles[2])} : ${f(DANCE.bounceStyles[1])};
    hop = (${f(DANCE.bounceM)} * bounce * bounceStyle * (1.0 - jump * ${f(DANCE.jumpBounceReduction)}) * hopBeatPulse
      + ${f(DANCE.jumpM)} * jump * crowdDancePulse(jumpBeat, jumpPeriod, jumpWidth))
      * bandScale * bandHopBias * waveCrest;
  }
  return vec3(sway * swayScale, nod * nodScale, hop * music) * drive;
}
#ifdef CROWD_CONCERT_TEMPLATE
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
#endif
`;

export class CrowdDanceUniforms {
  private readonly uCrowdDance = { value: new THREE.Vector4() };
  private readonly uCrowdBlend = { value: new THREE.Vector2() };
  private readonly uCrowdPattern = { value: new THREE.Vector4() };
  private readonly uCrowdBands = { value: new THREE.Vector4() };
  private readonly uCrowdArmLift = { value: 0 };
  private readonly uCrowdArmWave = { value: 0 };

  public setConcertArmMotion(armLift: number, armWave: number): void {
    this.uCrowdArmLift.value = Number.isFinite(armLift) ? Math.max(0, Math.min(1, armLift)) : 0;
    this.uCrowdArmWave.value = Number.isFinite(armWave) ? Math.max(-1, Math.min(1, armWave)) : 0;
  }

  public getConcertArmMotion(): { armLift: number; armWave: number } {
    return { armLift: this.uCrowdArmLift.value, armWave: this.uCrowdArmWave.value };
  }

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
    const isConcertTemplate = Boolean((material as THREE.MeshStandardMaterial).defines?.CROWD_CONCERT_TEMPLATE);
    registerShaderHook(material, {
      id: 'crowd-dance',
      cacheKey: isConcertTemplate ? '|crowd-dance-v3-concert' : '|crowd-dance-v2',
      order: 45,
      patch: (shader) => {
        const uniforms: Record<string, THREE.IUniform> = {
          uCrowdDance: this.uCrowdDance,
          uCrowdBlend: this.uCrowdBlend,
          uCrowdPattern: this.uCrowdPattern,
          uCrowdBands: this.uCrowdBands,
        };
        if (isConcertTemplate) {
          uniforms.uCrowdArmLift = this.uCrowdArmLift;
          uniforms.uCrowdArmWave = this.uCrowdArmWave;
        }
        // Match arm kinematics + pose shear with inverse transpose for normals. Apply motion after morphing.
        applyAtomicShaderPatch(shader, 'crowd-dance', {
          uniforms,
          vertex: [
            { anchor: '#include <common>', replacement: `#include <common>\n${DANCE_GLSL}` },
            {
              anchor: '#include <batching_vertex>',
              replacement: `#include <batching_vertex>
          vec3 dance = crowdMotion(instanceMatrix[3].xz);
          float dancerScaleY = max(length(instanceMatrix[1].xyz), 0.001);
          float dancePivot = crowdDancer.z < 0.0 ? ${f(DANCE.seatedPivotM)} / dancerScaleY : 0.0;
          #ifdef CROWD_CONCERT_TEMPLATE
          float cPart = floor(crowdArmPart.x + 0.5);
          float cArch = floor(crowdArchetype + 0.5);
          float cWaveNorm = clamp(uCrowdArmWave * sin((uCrowdDance.x * 0.5 + crowdDancer.w) * 6.2831853), -1.0, 1.0);
          float cArmLift = concertArmLift(cArch, cPart, uCrowdArmLift, crowdDancer.w);
          float cArmTheta = cArmLift * 2.95;
          float cArmCos = cos(cArmTheta);
          float cArmSin = sin(cArmTheta);
          float cArmTuck = 1.0 - 0.56 * cArmSin;
          float cWaveAngle = cWaveNorm * 0.14 * cArmLift;
          float cWaveCos = cos(cWaveAngle);
          float cWaveSin = sin(cWaveAngle);
          #endif`,
            },
            {
              anchor: '#include <defaultnormal_vertex>',
              replacement: `
          #ifdef CROWD_CONCERT_TEMPLATE
          if (cPart > 0.5 && cPart < 2.5) {
            float cnY1 = objectNormal.y * cArmCos - objectNormal.z * cArmSin;
            float cnZ1 = (objectNormal.y * cArmSin + objectNormal.z * cArmCos) / cArmTuck;
            float cnX2 = objectNormal.x * cWaveCos - cnY1 * cWaveSin;
            float cnY2 = objectNormal.x * cWaveSin + cnY1 * cWaveCos;
            objectNormal = normalize(vec3(cnX2, cnY2, cnZ1));
          }
          #endif
          float leanSlope = crowdDancer.z >= 0.0 || position.y > dancePivot ? 1.0 : 0.0;
          objectNormal.y -= leanSlope * dot(dance.xy, objectNormal.xz);
          #ifdef USE_TANGENT
            objectTangent.xz += leanSlope * dance.xy * objectTangent.y;
          #endif
          #include <defaultnormal_vertex>`,
            },
            {
              anchor: '#include <morphtarget_vertex>',
              replacement: `#include <morphtarget_vertex>
          #ifdef CROWD_CONCERT_TEMPLATE
          if (cPart > 2.5 && cPart < 3.5) {
            if (cArch < 1.5 || cArch > 2.5) {
              transformed = crowdArmPart.yzw;
            }
          } else if (cPart > 3.5) {
            if (cArch < 2.5) {
              transformed = crowdArmPart.yzw;
            } else {
              float phoneSwayX = cWaveNorm * 0.045;
              transformed.x += phoneSwayX;
              transformed.y += abs(phoneSwayX) * 0.15;
            }
          } else if (cPart > 0.5 && cPart < 2.5) {
            vec3 cRel = transformed - crowdArmPart.yzw;
            float cpY1 = cRel.y * cArmCos - cRel.z * cArmSin;
            float cpZ1 = (cRel.y * cArmSin + cRel.z * cArmCos) * cArmTuck;
            float cpX2 = cRel.x * cWaveCos - cpY1 * cWaveSin;
            float cpY2 = cRel.x * cWaveSin + cpY1 * cWaveCos;
            transformed = crowdArmPart.yzw + vec3(cpX2, cpY2, cpZ1);
          }
          #endif`,
            },
            {
              anchor: '#include <project_vertex>',
              replacement: `
          float leanHeight = crowdDancer.z < 0.0 ? max(0.0, transformed.y - dancePivot) : transformed.y;
          transformed.xz += dance.xy * leanHeight;
          transformed.y += dance.z / dancerScaleY;
          #include <project_vertex>`,
            },
          ],
        });
      },
    });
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
