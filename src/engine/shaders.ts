import { PRISM_AERIAL_GLSL, PRISM_ROTATION_RATE, PRISM_MIX_REACH_START, PRISM_MIX_REACH_END } from './prismPattern';
import { GOBO_PROJECTION_GLSL } from './goboProjection';
import {
  LASER_CONE_SPREAD_BASE,
  LASER_CONE_SPREAD_SCALE,
  LASER_SHEET_FAR_HALF_WIDTH_M,
  LASER_SHEET_HEIGHT_BASE,
  LASER_SHEET_HEIGHT_SCALE,
  LASER_SHEET_WIDTH_BASE,
  LASER_SHEET_WIDTH_SCALE,
  LASER_STARBURST_Y_BASE,
  LASER_STARBURST_Y_SCALE,
} from '../data/laserAim';
import { LED_ANGULAR_RESPONSE_GLSL } from './ledWallResponse';

const glslFloat = (n: number) => (Number.isInteger(n) ? `${n}.0` : String(n));

/**
 * Zero-blackout-leak screen-space Interleaved Gradient Noise (IGN) dither (`<= +-0.5/255`,
 * no time seed so stereo VR never shimmers, strictly gated on `luminance > 0` so exact
 * blackout stays bit-for-bit `(0, 0, 0)`). Applied post-tonemapping & post-sRGB encoding.
 */
export const IGN_DITHER_TAIL_GLSL = /* glsl */ `
{
  float ignLuma = max(gl_FragColor.r, max(gl_FragColor.g, gl_FragColor.b));
  if (ignLuma > 0.0005) {
    float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    gl_FragColor.rgb = max(vec3(0.0), gl_FragColor.rgb + (ign - 0.5) / 255.0);
  }
}
`;

/**
 * Pass-scoped direct-output tail for additive custom shaders (beams, lasers, pools, glare).
 * - Offscreen HDR targets (EffectComposer, linear cubemap captures): `TONE_MAPPING` is undefined
 *   and `outputColorSpace` is linear, so output stays straight linear RGB + alpha (exact HDR parity).
 * - Direct XR / default canvas targets (`material.toneMapped === true`): folds coverage alpha into
 *   linear RGB exactly once, applies Three.js r187 NeutralToneMapping (`toneMappingExposure`),
 *   transfers linear -> sRGB, and applies zero-blackout-leak screen-space IGN dither.
 */
export const DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL = /* glsl */ `
#if defined( TONE_MAPPING )
  gl_FragColor = vec4(gl_FragColor.rgb * gl_FragColor.a, 1.0);
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
#if defined( TONE_MAPPING )
  ${IGN_DITHER_TAIL_GLSL}
#endif
`;

/**
 * Pass-scoped direct-output tail for opaque or standard alpha-blended custom shaders (LED walls, vapor).
 * Leaves offscreen EffectComposer / linear capture targets linear and applies NeutralToneMapping +
 * sRGB transfer + zero-blackout-leak IGN dither automatically on direct WebXR / canvas targets.
 */
export const DIRECT_OUTPUT_SURFACE_TAIL_GLSL = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
#ifdef TONE_MAPPING
  ${IGN_DITHER_TAIL_GLSL}
#endif
`;

// Shared world-space haze keeps adjacent fixtures in the same moving air.
const AIR_GLSL = /* glsl */ `
  float hashAir(vec2 p) {
    vec3 q = fract(vec3(p.xyx) * 0.1031);
    q += dot(q, q.yzx + 33.33);
    return fract((q.x + q.y) * q.z);
  }

  float airNoise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 w = f * f * (3.0 - 2.0 * f);
    return mix(mix(hashAir(i), hashAir(i + vec2(1.0, 0.0)), w.x),
               mix(hashAir(i + vec2(0.0, 1.0)), hashAir(i + 1.0), w.x), w.y);
  }

  float airDensityVariation(vec3 world, float time) {
    float broad = airNoise(world.xz * 0.19 + world.y * vec2(0.12, -0.18) + vec2(-0.07, 0.04) * time);
    float fine = airNoise(world.xy * vec2(0.66, 0.85) + world.z * 0.31 + vec2(0.09, -0.11) * time);
    return 0.34 + 1.08 * broad + 0.44 * fine;
  }

  float airDensity(vec3 world, float time, float haze) {
    return (0.022 + 0.978 * haze) * airDensityVariation(world, time);
  }
`;

export const VOLUMETRIC_BEAM_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  uniform float uLensOffset;
#ifdef INSTANCED_BEAM
  attribute vec3 instColor;
  attribute vec4 instParams;
  attribute float instEndRadiusDelta;
  attribute vec4 instGobo; // slot (0..15), rotRad, focusLod (0..3.8), mix (0..1)
  flat varying vec3 vInstColor;
  flat varying vec4 vInstParams;
  flat varying vec4 vInstGobo;
#else
  uniform float uEndRadiusDelta;
#endif
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vRadial;
  varying vec3 vAxis;
  varying vec4 vCrossAndAzimuth;
  varying vec3 vBeamLens;
#if defined(USE_GOBO_ARRAY) || defined(USE_GOBO_PACKED)
  flat varying vec3 vGoboBasisX;
  flat varying vec3 vGoboBasisY;
  varying vec3 vGoboLens;
  varying float vGoboConeRadius;
#endif

  void main() {
    vUv = uv;
#ifdef INSTANCED_BEAM
    mat4 m = modelMatrix * instanceMatrix;
    vInstColor = instColor;
    vInstParams = instParams;
    vInstGobo = instGobo;
    float endRadiusDelta = instEndRadiusDelta;
#else
    mat4 m = modelMatrix;
    float endRadiusDelta = uEndRadiusDelta;
#endif
    vec3 local = position;
    local.xz -= normalize(normal.xz) * ((1.0 - uv.y) * endRadiusDelta);
    vec4 world = m * vec4(local, 1.0);
    vWorld = world.xyz;
    vRadial = normalize(mat3(m) * vec3(normal.x, 0.0, normal.z));
    vAxis = normalize(mat3(m) * vec3(0.0, sign(position.y), 0.0));
    vec3 lens = (m * vec4(0.0, sign(position.y) * uLensOffset, 0.0, 1.0)).xyz;
    vBeamLens = lens;
    vec3 across = cross(vAxis, cameraPosition - lens);
    across /= max(length(across), 0.0001);
    vec3 colX = normalize(m[0].xyz);
    vec3 colZ = normalize(m[2].xyz);
    vec2 basis = vec2(dot(across, colX), dot(across, colZ));
    float azimuth = dot(basis, basis) > 0.0001 ? atan(basis.y, basis.x) : 0.0;
    vCrossAndAzimuth = vec4(across, azimuth);
#if defined(USE_GOBO_ARRAY) || defined(USE_GOBO_PACKED)
    vec3 gX = colX - vAxis * dot(colX, vAxis);
    gX /= max(length(gX), 0.0001);
    vec3 gY = colZ - vAxis * dot(colZ, vAxis) - gX * dot(colZ, gX);
    float gYLen = length(gY);
    gY = gYLen > 0.0001 ? gY / gYLen : cross(vAxis, gX);
    vGoboBasisX = gX;
    vGoboBasisY = gY;
    vGoboLens = lens;
    vec3 worldOffset = (mat3(m) * vec3(local.x, 0.0, local.z));
    vGoboConeRadius = max(length(worldOffset), 0.005);
#endif
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

export const BEAM_DECK_GLSL = /* glsl */ `
  #ifndef DECK_COUNT
  #define DECK_COUNT 0
  #endif
  #if DECK_COUNT > 0
  uniform vec4 uDeckRects[DECK_COUNT];
  uniform float uDeckHeights[DECK_COUNT];
  uniform float uDeckTop;
  #endif
  float beamDeckHeight(vec3 p) {
    float h = 0.0;
    #if DECK_COUNT > 0
    if (p.y < uDeckTop + 0.24) {
      for (int i = 0; i < DECK_COUNT; ++i) {
        vec4 r = uDeckRects[i];
        if (all(greaterThanEqual(p.xz, r.xy)) && all(lessThanEqual(p.xz, r.zw))) {
          h = max(h, uDeckHeights[i]);
        }
      }
    }
    #endif
    return h;
  }
`;

export const VOLUMETRIC_BEAM_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
#ifdef INSTANCED_BEAM
  flat varying vec3 vInstColor;
  flat varying vec4 vInstParams;
  flat varying vec4 vInstGobo;
  uniform float uHaze, uTime;
  #define uColor vInstColor
  #define uIntensity vInstParams.x
  #define uSoftness vInstParams.z
  #define uSeed vInstParams.w
  #define uGobo vInstGobo
#else
  uniform vec3 uColor;
  uniform float uIntensity, uHaze, uTime, uPrism, uPrismTopology, uSoftness, uSeed;
  uniform vec4 uGobo;
#endif
  uniform float uFloorY;
  ${BEAM_DECK_GLSL}
  uniform vec4 uBackWallPlane;
  // Optional scene-global finite scrim plane blocker (uScrimNormalT.w == 0 disables attenuation).
  uniform vec3 uScrimCenter;
  uniform vec4 uScrimNormalT;  // xyz = unit normal, w = transmission T in (0, 1] when active else 0
  uniform vec4 uScrimRightHW;  // xyz = unit right axis, w = halfWidth
  uniform vec4 uScrimUpHH;     // xyz = unit up axis, w = halfHeight
  varying vec2 vUv;
  varying vec3 vWorld;
  varying vec3 vRadial;
  varying vec3 vAxis;
  varying vec4 vCrossAndAzimuth;
  varying vec3 vBeamLens;
#if defined(USE_GOBO_ARRAY) || defined(USE_GOBO_PACKED)
  flat varying vec3 vGoboBasisX;
  flat varying vec3 vGoboBasisY;
  varying vec3 vGoboLens;
  varying float vGoboConeRadius;
#endif
  ${AIR_GLSL}
  ${PRISM_AERIAL_GLSL}
  ${GOBO_PROJECTION_GLSL}

  const float BEAM_FRONT_WEIGHT = 0.40;
  const float BEAM_SCATTER_CAP = 2.50;
  const float BEAM_EDGE_SOFTNESS = 0.58;
  const float BEAM_NEAR_FADE_START_M = 0.60;
  const float BEAM_NEAR_FADE_END_M = 3.00;
  const float BEAM_LENS_GAIN = 0.30;
  const float BEAM_LENS_FALLOFF = 160.0;
  const float BEAM_LENS_HAZE_FLOOR = 0.06;

  float beamHgPhase(float mu) {
    const float g = 0.62;
    const float g2 = g * g;
    float denom = max(1e-4, 1.0 + g2 - 2.0 * g * mu);
    return (1.0 - g2) / (12.5663706 * denom * sqrt(denom));
  }

  float beamHazeScatter(float mu) {
    const float p90 = 0.72 * ((1.0 - 0.3844) / (12.5663706 * 1.6288811)) + 0.28 / 12.5663706;
    float pMix = 0.72 * beamHgPhase(mu) + 0.28 / 12.5663706;
    return min(BEAM_SCATTER_CAP, pMix / p90);
  }

  float beamProfile(float across, float fieldRadius, float reach, float wash, vec3 p, vec3 radial, float radius, bool integrated, vec4 goboSpan) {
    float chord = sqrt(max(0.0, 1.0 - across * across));
    float profileChord = sqrt(max(0.0, 1.0 - fieldRadius * fieldRadius));
    // Dual-zone aerial profile: crisp central shaft + broad atmospheric sheath for beams,
    // transitioning smoothly to a soft Gaussian wash distribution as softness rises.
    float beamCore = pow(profileChord, 3.2) * 0.62 + pow(profileChord, 1.25) * 0.48;
    float washProfile = pow(profileChord, 3.6);
    float profile = mix(beamCore, washProfile, wash);

#ifdef INSTANCED_BEAM
    float prismMix = abs(vInstParams.y);
    bool linearPrism = vInstParams.y < 0.0;
#else
    float prismMix = uPrism;
    bool linearPrism = uPrismTopology > 0.5;
#endif
    if (prismMix > 0.001) {
      float phase = uTime * ${PRISM_ROTATION_RATE} + uSeed - vCrossAndAzimuth.w;
      float bundle = prismAerialBundle(across, phase, reach, linearPrism);
      float prismProfile = (integrated ? 1.0 : chord) * mix(profile, 0.055 + 0.48 * bundle, smoothstep(${PRISM_MIX_REACH_START}, ${PRISM_MIX_REACH_END}, reach));
      profile = prismMix >= 0.999 ? prismProfile : mix(profile, prismProfile, clamp(prismMix, 0.0, 1.0));
    }

#if defined(USE_GOBO_ARRAY) || defined(USE_GOBO_PACKED)
    if (uGobo.x >= 0.5 && uGobo.w > 0.001 && wash < 0.5) {
      // Shared optical projection basis (O, D, X, Y) sampled along the visible ray (or legacy chord)
      // using static seed + fragCoord jitter (never time) and analytic LOD (zero post-discard derivatives).
      vec3 chordDir = cross(vCrossAndAzimuth.xyz, vAxis);
      chordDir /= max(length(chordDir), 0.0001);
      float coneR = max(radius, 0.01);
      float camDist = length(cameraPosition - p);
      float analyticLod = log2(max(1.0, (camDist * 0.0022) / max(coneR / 64.0, 1e-4)));
      float jitter = goboStaticJitter(gl_FragCoord.xy, uSeed);
      float goboAccum = 0.0;
      #ifdef GOBO_LOW_TIER
        const int GOBO_STEPS = 2;
      #else
        const int GOBO_STEPS = 4;
      #endif
      float invSteps = 1.0 / float(GOBO_STEPS);
      vec3 axisCenter = p - radial * coneR;
      vec3 acrossVec = vCrossAndAzimuth.xyz * (across * coneR);
      for (int s = 0; s < GOBO_STEPS; s++) {
        float frac = ((float(s) + jitter) * invSteps) * 2.0 - 1.0;
        vec3 sampleWorld = integrated ? p + goboSpan.xyz * frac : axisCenter + acrossVec + chordDir * (frac * chord * coneR);
        float sampleRadius = integrated ? max(radius + goboSpan.w * frac, 0.01) : coneR;
        vec3 deltaG = sampleWorld - vGoboLens;
        float zG = dot(deltaG, vAxis);
        vec3 radialG = deltaG - zG * vAxis;
        vec2 qG = vec2(dot(radialG, vGoboBasisX), dot(radialG, vGoboBasisY)) / sampleRadius;
        vec2 rotG = goboRotateUv(qG, uGobo.y);
        vec2 goboUv = 0.5 + 0.5 * rotG;
        goboAccum += sampleGoboPattern(goboUv, uGobo.x, analyticLod, uGobo.z);
      }
      float goboFactor = goboAccum * invSteps;
      profile *= mix(1.0, 0.14 + 0.96 * goboFactor, clamp(uGobo.w, 0.0, 1.0));
    }
#endif
    return profile;
  }

  float beamClipFade(vec3 point) {
    // Finite analytic soft intersections against floor, bounded stage deck, and oriented back wall.
    float floorFade = smoothstep(-0.04, 0.28, point.y - uFloorY);
    float deckY = beamDeckHeight(point);
    float deckFade = deckY > 0.0 ? smoothstep(-0.04, 0.24, point.y - deckY) : 1.0;
    float wallDist = dot(point, uBackWallPlane.xyz) + uBackWallPlane.w;
    float wallFade = smoothstep(-0.05, 0.36, wallDist);
    float scrimAtten = 1.0;
    if (uScrimNormalT.w > 0.001) {
      vec3 segDir = point - vBeamLens;
      float segDenom = dot(segDir, uScrimNormalT.xyz);
      if (abs(segDenom) > 1e-5) {
        float segT = dot(uScrimCenter - vBeamLens, uScrimNormalT.xyz) / segDenom;
        if (segT > 0.001 && segT < 0.999) {
          vec3 hitDelta = (vBeamLens + segDir * segT) - uScrimCenter;
          float hitU = abs(dot(hitDelta, uScrimRightHW.xyz));
          float hitV = abs(dot(hitDelta, uScrimUpHH.xyz));
          if (hitU <= uScrimRightHW.w && hitV <= uScrimUpHH.w) {
            scrimAtten = uScrimNormalT.w;
          }
        }
      }
    }
    float clipFade = floorFade * deckFade * wallFade * scrimAtten;
    return clipFade;
  }

  float beamAttenuation(float reach, float wash) {
    return (1.0 - smoothstep(0.62, 1.0, reach)) / (1.0 + reach * mix(4.2, 8.5, wash));
  }

  void main() {
    #include <clipping_planes_fragment>
    if (uIntensity < 0.001) discard;
    float reach = clamp(1.0 - vUv.y, 0.0, 1.0);
    vec3 eye = normalize(cameraPosition - vWorld);
    float across = dot(normalize(vRadial), vCrossAndAzimuth.xyz);
    float chord = sqrt(max(0.0, 1.0 - across * across));
    float wash = smoothstep(1.6, 2.4, uSoftness);
    float radius = 0.0;
#if defined(USE_GOBO_ARRAY) || defined(USE_GOBO_PACKED)
    radius = vGoboConeRadius;
#endif
    float profile = beamProfile(across, abs(across), reach, wash, vWorld, vRadial, radius, false, vec4(0.0));
    float attenuation = beamAttenuation(reach, wash);
    float scatter = 0.80 * beamHazeScatter(clamp(dot(eye, vAxis), -1.0, 1.0));
    float edgeSoft = smoothstep(0.0, BEAM_EDGE_SOFTNESS, chord);
    float clipFade = beamClipFade(vWorld);
    // Split one volume's energy between its entry and exit surfaces. The exit also renders from inside the cone.
    float faceWeight = gl_FrontFacing ? BEAM_FRONT_WEIGHT : 1.0 - BEAM_FRONT_WEIGHT;
    float density = uHaze > 0.0 ? uHaze * airDensityVariation(vWorld, uTime) : 0.0;
    float body = mix(0.38, 0.20, wash) * density * attenuation * profile * edgeSoft * scatter * clipFade * faceWeight;
    float lens = BEAM_LENS_GAIN * exp(-BEAM_LENS_FALLOFF * reach) * profile * (BEAM_LENS_HAZE_FLOOR + uHaze);
    float nearEyeFade = smoothstep(BEAM_NEAR_FADE_START_M, BEAM_NEAR_FADE_END_M, length(cameraPosition - vWorld));
    // AdditiveBlending applies source alpha: supply straight linear RGB once per face.
    gl_FragColor = vec4(uColor, clamp((body + lens) * uIntensity * nearEyeFade, 0.0, 1.0));
    ${DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL}
  }
`;

const LASER_GLSL = /* glsl */ `
  uniform vec3 uColorA, uColorB;
  uniform float uColorMode, uIntensity, uHaze, uTime, uBeamCount, uSpeed, uStrobe, uAudioPulse, uSeed;
  varying vec2 vUv;
  varying vec3 vWorld;
  ${AIR_GLSL}

  vec3 laserColor(float position, float t) {
    if (uColorMode > 1.5) {
      float hue = fract(position + t * 0.08 + uSeed * 0.17);
      return clamp(abs(fract(hue + vec3(0.0, 0.666667, 0.333333)) * 6.0 - 3.0) - 1.0, 0.0, 1.0);
    }
    if (uColorMode > 0.5) {
      float split = smoothstep(-0.24, 0.24, sin(position * 18.849556 + t * 0.30));
      return mix(uColorA, uColorB, split);
    }
    return uColorA;
  }

  // Box-filter subpixel rays. Averaging a narrow periodic pulse preserves its
  // integrated light at the projector tip and in distant views.
  float integratedRay(float phase, float duty) {
    return floor(phase) * duty + min(fract(phase), duty);
  }

  float rayMask(float phase, float duty) {
    float width = max(fwidth(phase), 0.045);
    float start = phase - 0.5 + 0.5 * duty - 0.5 * width;
    return clamp((integratedRay(start + width, duty) - integratedRay(start, duty)) / width, 0.0, 1.0);
  }

  bool blanked() {
    return uIntensity <= 0.001 ||
      (uStrobe > 0.02 && fract(uTime * (4.0 + uStrobe * 26.0) + uSeed) < 0.45);
  }

  float laserTransmission(float reach) {
    return (1.0 - smoothstep(0.62, 1.0, reach)) / (1.0 + 1.55 * reach);
  }
`;

export const LASER_SHEET_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  uniform float uTime, uPhaseOffset, uPattern, uSpeed, uSpreadX, uSpreadY, uAudioPulse, uSeed;
  varying vec2 vUv;
  varying vec3 vWorld;

  void main() {
    vUv = uv;
    float t = uTime * (0.45 + uSpeed * 2.6) + uPhaseOffset;
    float reach = uv.y;
    float x = uv.x * 2.0 - 1.0;
    float width = ${glslFloat(LASER_SHEET_WIDTH_BASE)} + uSpreadX * ${glslFloat(LASER_SHEET_WIDTH_SCALE)};
    float height = ${glslFloat(LASER_SHEET_HEIGHT_BASE)} + uSpreadY * ${glslFloat(LASER_SHEET_HEIGHT_SCALE)};
    vec3 pos = position;
    pos.x *= width;
    // StageEngine supplies a fan in XZ with its aperture at +0.31 Z.
    // Each point of a scanned figure traces a straight ray from that aperture.
    if (uPattern < 0.5) {
      float liquid = 0.64 * sin(3.4 * x + t + uSeed) + 0.18 * sin(7.1 * x - 1.2 * t);
      pos.y += reach * height * liquid;
    } else if (uPattern < 2.5) {
      pos.y += reach * height * x * sin(t * 0.55 + uSeed) * 0.28;
    } else if (uPattern < 3.5) {
      pos.y += reach * height * (1.0 + 0.18 * uAudioPulse) * sin(x * 5.8 + t * 1.6 + uSeed);
    } else if (uPattern < 4.5) {
      pos.y += reach * height * sin(t * 0.7 + uSeed) * 0.32;
    } else if (uPattern < 5.5) {
      float angle = uv.x * 6.2831853 + t * 0.32 + uSeed;
      float radius = 0.60 + 0.36 * cos(5.0 * angle - t * 0.55);
      pos.x = width * (0.07 + reach * ${glslFloat(LASER_SHEET_FAR_HALF_WIDTH_M)}) * cos(angle) * radius;
      pos.y = (0.05 + reach * (${glslFloat(LASER_STARBURST_Y_BASE)} + uSpreadY * ${glslFloat(LASER_STARBURST_Y_SCALE)})) * sin(angle) * radius;
    } else {
      pos.y += reach * height * sin(t * 0.86 + uSeed) * 0.15;
    }
    vec4 world = modelMatrix * vec4(pos, 1.0);
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

export const LASER_SHEET_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform float uPattern, uPhaseOffset;
  ${LASER_GLSL}

  void main() {
    if (blanked()) discard;
    float reach = vUv.y;
    float x = vUv.x;
    float t = uTime * (0.45 + uSpeed * 2.6) + uPhaseOffset;
    float phase = x * max(1.0, uBeamCount);
    float rays = rayMask(phase, 0.105);
    float sheet = 0.0;
    if (uPattern < 0.5) {
      sheet = 0.048 + 0.16 * exp(-12.0 * abs(x - 0.5 - 0.47 * sin(t * 0.70 + uSeed)));
      rays *= 0.55;
    } else if (uPattern >= 2.5 && uPattern < 3.5) {
      sheet = 0.045;
    } else if (uPattern >= 3.5 && uPattern < 4.5) {
      rays *= 0.58 + 0.42 * cos(floor(phase) * 1.57 - t * 2.4);
    } else if (uPattern >= 4.5 && uPattern < 5.5) {
      rays *= 0.60 + 0.40 * pow(0.5 + 0.5 * cos(x * 31.416 + t), 2.0);
    } else if (uPattern >= 5.5) {
      float scanner = abs(x - 0.5 - 0.48 * sin(t * 1.5 + uSeed));
      sheet = 0.065 + 0.82 * exp(-50.0 * scanner);
      rays *= 0.23;
    }
    float side = smoothstep(0.0, 0.009, min(x, 1.0 - x));
    float density = airDensity(vWorld, uTime, uHaze);
    float signal = (0.69 * rays + sheet) * side * laserTransmission(reach);
    float glow = 0.20 * exp(-48.0 * reach);
    float nearEyeFade = smoothstep(0.30, 1.00, length(cameraPosition - vWorld));
    float alpha = (signal + glow) * density * uIntensity * (1.0 + 0.15 * uAudioPulse) * nearEyeFade;
    #include <clipping_planes_fragment>
    gl_FragColor = vec4(laserColor(x, t), clamp(alpha, 0.0, 1.0));
    ${DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL}
  }
`;

export const LASER_CONE_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  uniform float uTime, uPhaseOffset, uSpeed, uSpreadX, uSpreadY, uAudioPulse, uSeed;
  varying vec2 vUv;
  varying vec3 vWorld;

  void main() {
    vUv = uv;
    vec3 pos = position;
    // The cone already points along +Z. Its circular aperture is in XY.
    float angle = uv.x * 6.2831853;
    float t = uTime * (0.45 + uSpeed * 2.6) + uPhaseOffset;
    float reach = 1.0 - uv.y;
    float morph = 1.0 + reach * (0.09 * sin(4.0 * angle + t + uSeed) + 0.08 * uAudioPulse);
    pos.xy *= vec2(${glslFloat(LASER_CONE_SPREAD_BASE)} + uSpreadX * ${glslFloat(LASER_CONE_SPREAD_SCALE)}, ${glslFloat(LASER_CONE_SPREAD_BASE)} + uSpreadY * ${glslFloat(LASER_CONE_SPREAD_SCALE)}) * morph;
    vec4 world = modelMatrix * vec4(pos, 1.0);
    vWorld = world.xyz;
    vec4 mvPosition = viewMatrix * world;
    gl_Position = projectionMatrix * mvPosition;
    #include <clipping_planes_vertex>
  }
`;

export const LASER_CONE_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  uniform float uRotation, uPhaseOffset, uRotOffset;
  ${LASER_GLSL}

  void main() {
    if (blanked()) discard;
    float reach = 1.0 - vUv.y;
    float t = uTime * (0.45 + uSpeed * 2.6) + uPhaseOffset;
    float around = vUv.x + (uTime * uRotation + uRotOffset) * 0.09 + uSeed;
    float rays = rayMask(around * max(1.0, uBeamCount), 0.10);
    vec3 rawNormal = cross(dFdx(vWorld), dFdy(vWorld));
    #include <clipping_planes_fragment>
    vec3 surfaceNormal = dot(rawNormal, rawNormal) > 1e-10 ? normalize(rawNormal) : vec3(0.0, 1.0, 0.0);
    vec3 toCam = cameraPosition - vWorld;
    vec3 viewDir = dot(toCam, toCam) > 1e-10 ? normalize(toCam) : vec3(0.0, 0.0, 1.0);
    float rim = 1.0 - abs(dot(surfaceNormal, viewDir));
    float sheet = 0.012 + 0.055 * rim * rim * rim;
    float density = airDensity(vWorld, uTime, uHaze);
    float energy = (0.55 * rays + sheet) * laserTransmission(reach) + 0.11 * exp(-45.0 * reach);
    float nearEyeFade = smoothstep(0.30, 1.00, length(cameraPosition - vWorld));
    float alpha = energy * density * uIntensity * (1.0 + 0.14 * uAudioPulse) * nearEyeFade;
    gl_FragColor = vec4(laserColor(around, t), clamp(alpha, 0.0, 1.0));
    ${DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL}
  }
`;

export const LED_WALL_VERT = /* glsl */ `
  #include <clipping_planes_pars_vertex>
  #include <fog_pars_vertex>
  varying vec2 vUv;
#ifdef LED_ANGULAR_RESPONSE
  varying vec3 vViewNormal;
  varying vec3 vViewDir;
#endif
  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
#ifdef LED_ANGULAR_RESPONSE
    vec4 mvPos = mvPosition;
    vec3 transformedNormal = normalMatrix * normal;
  #ifdef FLIP_SIDED
    transformedNormal = -transformedNormal;
  #endif
    vViewNormal = transformedNormal;
    vViewDir = -mvPos.xyz;
    gl_Position = projectionMatrix * mvPos;
#else
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
#endif
    #include <clipping_planes_vertex>
    #include <fog_vertex>
  }
`;

export const LED_WALL_FRAG = /* glsl */ `
  #include <clipping_planes_pars_fragment>
  #include <fog_pars_fragment>
  uniform float uTime;
  uniform float uPhaseOffset;
  uniform float uMode; // 0=tunnel, 1=cybergrid, 2=spectrum, 3=plasma, 4=strobe_bars, 5=mandala, 6=tour_text, 7=custom
  uniform float uBrightness;
  uniform float uEmissiveGain;
  uniform float uSpeed;
  uniform vec3 uColorA;
  uniform vec3 uColorB;
  uniform float uBass;
  uniform float uMid;
  uniform float uHigh;
  uniform float uBeatPulse;
  uniform sampler2D uCustomTex;
  uniform sampler2D uTextTex;
  uniform float uTextRegion;
  uniform float uHasCustom;
  uniform float uCustomTexDecode;
  uniform float uFlashLimited;
  uniform float uAspect;
  uniform vec2 uCanvasPixels;
  uniform vec2 uCabinetGrid;
  uniform bool uPixelSnap;

  varying vec2 vUv;
#ifdef LED_ANGULAR_RESPONSE
  varying vec3 vViewNormal;
  varying vec3 vViewDir;
  ${LED_ANGULAR_RESPONSE_GLSL}
#endif

  vec3 srgbToLinear(vec3 c) {
    vec3 clamped = clamp(c, 0.0, 1.0);
    return mix(clamped / 12.92, pow((clamped + 0.055) / 1.055, vec3(2.4)), step(vec3(0.04045), clamped));
  }

  vec2 mediaUV(vec2 uv, float sourceAspect) {
    float ratio = uAspect / sourceAspect;
    return (uv - 0.5) * vec2(max(ratio, 1.0), max(1.0 / ratio, 1.0)) + 0.5;
  }

  float inFrame(vec2 uv) {
    return step(0.0, min(uv.x, uv.y)) * step(max(uv.x, uv.y), 1.0);
  }

  float stroke(float distanceToCenter, float halfWidth, float pixelWidth) {
    return 1.0 - smoothstep(halfWidth, halfWidth + pixelWidth, abs(distanceToCenter));
  }

  vec3 hsv2rgb(vec3 c) {
    vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
    vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
    return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
  }

  void main() {
    if (uBrightness <= 0.0) {
      #include <clipping_planes_fragment>
      gl_FragColor = vec4(0.0, 0.0, 0.0, 1.0);
      return;
    }

    vec2 uv = vUv;
    vec2 diode = vUv * uCanvasPixels;
    vec2 footprint = fwidth(diode);
    float resolve = 1.0 - smoothstep(0.20, 0.65, max(footprint.x, footprint.y));
    if (uPixelSnap) {
      vec2 center = (clamp(floor(diode), vec2(0.0), uCanvasPixels - 1.0) + 0.5) / uCanvasPixels;
      uv = mix(uv, center, resolve);
    }
    vec2 p = (uv - 0.5) * vec2(uAspect, 1.0);
    float t = uTime * (0.4 + uSpeed * 2.2) + uPhaseOffset;
    vec3 col = vec3(0.0);

    if (uMode < 0.5) {
      // The scenic wall carries the receding portals. The portrait relay
      // screens pick up their diagonal facets as moving banks of louvers.
      col = vec3(0.0012, 0.0020, 0.0034);
      if (uAspect > 1.25) {
        vec2 q = abs(p * vec2(1.75 / uAspect, 1.92));
        float radius = max(max(q.x, q.y), (q.x + q.y) * 0.68);
        float pixel = max(0.001, fwidth(radius));
        float vignette = 1.0 - smoothstep(0.53, 1.18, radius);
        float edge = (1.0 - smoothstep(0.84, 1.01, radius)) * smoothstep(0.09, 0.19, radius);
        col += mix(uColorA, uColorB, radius) * (0.035 + 0.12 * vignette);
        for (int gate = 0; gate < 5; ++gate) {
          float depth = fract(float(gate) * 0.2 + t * 0.075);
          float size = 0.085 + 0.98 * depth * depth;
          float fade = smoothstep(0.03, 0.21, depth) * (1.0 - smoothstep(0.86, 1.0, depth));
          float line = stroke(radius - size, 0.003 + 0.005 * depth, pixel);
          float trim = stroke(radius - size * 1.044, 0.0015, pixel) * smoothstep(0.3, 0.7, q.x);
          float corner = smoothstep(0.20 * size, 0.61 * size, min(q.x, q.y));
          vec3 ink = mix(uColorA * 0.81, uColorB * 1.25, corner);
          float glow = 1.0 - smoothstep(0.0, 0.09 + 0.04 * depth, abs(radius - size));
          col += ink * (0.75 * line + 0.20 * trim + 0.24 * glow) * edge * fade * (0.83 + 0.50 * depth + 0.30 * uBeatPulse);
        }
      } else {
        vec2 q = abs(uv - 0.5);
        float column = smoothstep(0.012, 0.035, q.x) * (1.0 - smoothstep(0.37, 0.46, q.x));
        float slat = (uv.y - q.x * 0.58) * 7.0 - t * 0.24;
        float facet = stroke(fract(slat) - 0.5, 0.058, max(0.01, fwidth(slat)));
        float lit = 0.50 + 0.45 * cos(slat * 0.90 - t * 0.25);
        vec3 bank = mix(uColorA * 0.70, uColorB, smoothstep(0.5, 0.8, lit));
        float fill = 0.10 + 0.32 * lit * column;
        col += bank * (fill + 0.65 * facet * column) * (1.0 - smoothstep(0.39, 0.49, q.y));
      }
    } else if (uMode < 1.5) {
      // 1: Cyber Grid & Horizon Sun
      float horizon = 0.44;
      if (uv.y < horizon) {
        float py = max(0.015, horizon - uv.y);
        float gx = (uv.x - 0.5) / py;
        float gz = 0.55 / py + t * 2.2;
        float lineX = smoothstep(0.92, 0.99, abs(sin(gx * 3.14159)));
        float lineZ = smoothstep(0.9, 0.99, abs(sin(gz * 3.14159)));
        float g = max(lineX, lineZ);
        col = mix(uColorA, uColorB, clamp(py * 2.2, 0.0, 1.0)) * g * (0.85 + uBass * 1.1);
        col += uColorB * 0.12 * (1.0 - py * 2.0);
      } else {
        vec2 sunP = vec2((uv.x - 0.5) * uAspect, uv.y - horizon - 0.15);
        float d = length(sunP);
        float sun = 1.0 - smoothstep(0.29, 0.32 + uBass * 0.05, d);
        float stripes = smoothstep(0.15, 0.35, fract(uv.y * 28.0 - t * 0.3));
        vec3 sunCol = mix(uColorB, uColorA, clamp(uv.y * 1.4, 0.0, 1.0));
        col = sunCol * sun * mix(1.0, stripes, smoothstep(0.45, 0.7, 1.0 - uv.y)) * 1.4;
        col += uColorA * exp(-abs(uv.y - horizon) * 28.0) * (0.9 + uBeatPulse * 0.9);
      }
    } else if (uMode < 2.5) {
      // 2: Arena Audio Spectrum Bars
      float cols = 32.0;
      float idx = floor(uv.x * cols);
      float cellX = fract(uv.x * cols);
      float sym = abs((idx / cols) - 0.5) * 2.0; // symmetric from center
      float wave = 0.28 + 0.32 * sin(sym * 8.0 - t * 4.5) * cos(sym * 3.0 + t * 2.1);
      float barH = clamp(
        mix(uBass, uHigh, sym) * 0.85 + uMid * 0.35 + wave * 0.35 + uBeatPulse * 0.22 * (1.0 - sym),
        0.08,
        0.96
      );
      float distFromCenterY = abs(uv.y - 0.5) * 2.0;
      float inBar = step(distFromCenterY, barH) * smoothstep(0.08, 0.18, min(cellX, 1.0 - cellX));
      float seg = smoothstep(0.12, 0.25, fract(distFromCenterY * 18.0));
      vec3 barCol = mix(uColorA, uColorB, distFromCenterY);
      col = barCol * inBar * seg * 1.35;
      col += uColorA * exp(-distFromCenterY * 14.0) * 0.35;
    } else if (uMode < 3.5) {
      // 3: Liquid Plasma
      vec2 q = p * 2.2;
      float v = sin(q.x * 2.1 + t) + sin(q.y * 2.4 - t * 1.3) + sin((q.x + q.y) * 1.8 + t * 0.8);
      v += sin(length(q * 2.0) - t * 2.1);
      float f = 0.5 + 0.5 * sin(v * 1.6);
      vec3 c1 = mix(uColorA, uColorB, f);
      vec3 c2 = hsv2rgb(vec3(fract(f * 0.35 + t * 0.08), 0.9, 1.0));
      col = mix(c1, c2, 0.32) * (0.65 + 0.65 * pow(f, 2.0)) * (0.85 + uBass * 0.8);
    } else if (uMode < 4.5) {
      // 4: Kinetic Strobe Bars & Chevrons
      float chevSpeed = uFlashLimited > 0.5 ? 0.55 : 2.6;
      float chev = abs(uv.x - 0.5) * 6.0 - uv.y * 2.2 + t * chevSpeed;
      float band = pow(0.5 + 0.5 * sin(chev * 6.28318), uFlashLimited > 0.5 ? 2.5 : 6.0);
      float beatFlash = uFlashLimited > 0.5 ? 0.0 : uBeatPulse * 1.2;
      vec3 c = mix(uColorA, uColorB, step(0.5, fract(chev * 0.5)));
      col = mix(c * band * (uFlashLimited > 0.5 ? 1.0 : 1.4), vec3(1.0), clamp(beatFlash * band * 0.75, 0.0, 0.85));
    } else if (uMode < 5.5) {
      // 5: Sacred Mandala / Kaleidoscope
      float r = length(p);
      float a = atan(p.y, p.x);
      float k = abs(fract(a * 6.0 / 6.28318 + t * 0.12) - 0.5) * 2.0;
      float pat = sin(r * 16.0 - t * 3.0) * cos(k * 9.0 + r * 6.0);
      float glow = smoothstep(0.1, 0.95, abs(pat));
      vec3 c = mix(uColorA, uColorB, 0.5 + 0.5 * sin(r * 5.0 - t * 2.0));
      col = c * glow * (1.0 - r * 0.65) * (0.95 + uMid * 0.9 + uBeatPulse * 0.5);
    } else if (uMode < 6.5) {
      // 6: Tour Typography Wall
      vec2 textUV = mediaUV(uv, 2.0);
      float textMask = texture2D(uTextTex, vec2(textUV.x, clamp(textUV.y, 0.0, 1.0) * 0.5 + uTextRegion)).a * inFrame(textUV);
      float bgWave = 0.5 + 0.5 * sin(uv.x * 12.0 + t * 2.2) * cos(uv.y * 6.0 - t * 1.4);
      vec3 bg = mix(uColorA, uColorB, uv.x) * (0.035 + 0.055 * bgWave) * (0.8 + uBass * 0.8);
      vec3 fg = mix(vec3(1.0), mix(uColorA, uColorB, 0.5 + 0.5 * sin(t + uv.x * 4.0)), 0.32) * (1.25 + uBeatPulse * 0.55);
      col = mix(bg, fg, textMask);
    } else {
      // 7: User-uploaded Image / Video
      if (uHasCustom > 0.5) {
        vec2 size = max(vec2(textureSize(uCustomTex, 0)), vec2(1.0));
        vec2 imageUV = mediaUV(uv, size.x / size.y);
        vec3 sampled = texture2D(uCustomTex, imageUV).rgb;
        if (uCustomTexDecode > 0.5) {
          sampled = srgbToLinear(sampled);
        }
        col = sampled * inFrame(imageUV) * (1.05 + uBeatPulse * 0.25);
      } else {
        col = mix(uColorA, uColorB, uv.x) * 0.25;
      }
    }

    // Resolve diodes only when the camera is close enough to see them.
    vec2 dotUv = fract(diode) - 0.5;
    float diodeMask = mix(0.96, 1.03 - 0.22 * smoothstep(0.12, 0.31, dot(dotUv, dotUv)), resolve);
    vec2 cabinet = vUv * uCabinetGrid;
    vec2 seam = abs(fract(cabinet + 0.5) - 0.5);
    vec2 seamWidth = max(fwidth(cabinet), vec2(0.001));
    vec2 gap = (1.0 - smoothstep(vec2(0.003), vec2(0.003) + seamWidth, seam)) * min(vec2(1.0), 0.014 / seamWidth);
    vec2 cell = clamp(floor(cabinet), vec2(0.0), uCabinetGrid - 1.0);
    float variation = (fract(dot(cell, vec2(0.3183, 0.7549))) - 0.5) * 0.08;
    float resolvedCabinet = step(1.5, max(uCabinetGrid.x, uCabinetGrid.y))
      * (1.0 - smoothstep(0.45, 1.4, max(seamWidth.x, seamWidth.y)));
    vec3 outRgb = max(col, vec3(0.0)) * diodeMask * (1.0 + variation * resolvedCabinet)
      * (1.0 - 0.20 * max(gap.x, gap.y)) * uBrightness * 0.78 * uEmissiveGain;
#ifdef LED_ANGULAR_RESPONSE
    outRgb *= evaluateLedAngularGainFromView(vViewNormal, vViewDir, gl_FrontFacing);
#endif
    #include <clipping_planes_fragment>
    gl_FragColor = vec4(outRgb, 1.0);
    #include <fog_fragment>
    ${DIRECT_OUTPUT_SURFACE_TAIL_GLSL}
  }
`;
