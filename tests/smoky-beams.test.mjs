import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createServer } from 'vite';

const REPO_ROOT = resolve('.');

let server;
let contactAoPass;
let beamIntervalGlsl;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'error',
  });
  contactAoPass = await server.ssrLoadModule('/src/engine/contactAoPass.ts');
  beamIntervalGlsl = await server.ssrLoadModule('/src/engine/beamIntervalGlsl.ts');
});

after(async () => {
  if (server) await server.close();
});

const count = (text, needle) => text.split(needle).length - 1;

describe('Sprint 96 smoky beams', () => {
  it('the beam hook samples smoke three times, keeps one beam profile and clip fade, and bumps its cache key', () => {
    const source = readFileSync(join(REPO_ROOT, 'src', 'engine', 'beamVolume.ts'), 'utf8').replace(/\r\n/g, '\n');
    const hookStart = source.indexOf('const INTERVAL_HOOK');
    assert.ok(hookStart > 0);
    const hook = source.slice(hookStart, source.indexOf('\n};', hookStart));
    assert.match(hook, /cacheKey: '\|sf\.beamInterval5'/);
    assert.equal(count(source, 'sf.beamInterval4'), 0, 'old cache key must not survive');

    const output = hook.slice(hook.indexOf('anchor: FRAGMENT_OUTPUT'));
    assert.equal(count(output, 'airDensityVariation('), 3);
    assert.equal(count(output, 'sfSmokeWisp('), 3);
    assert.equal(count(output, 'beamProfile('), 1);
    assert.equal(count(output, 'beamClipFade('), 1);
    assert.equal(count(output, 'sfSegmentedBeamScatter('), 1);
    assert.equal(count(output, 'sfUniformBeamScatter('), 0, 'the middle-point scatter is replaced by the segmented one');

    // The wisp helper is defined once, in the volume fragment that is spliced in ahead of beamProfile.
    assert.equal(count(source, 'float sfSmokeWisp(vec3 p)'), 1);
    assert.ok(source.indexOf('float sfSmokeWisp(vec3 p)') < hookStart);
  });

  it('declares sfSegmentedBeamScatter next to sfUniformBeamScatter and keeps the uniform one', () => {
    const glsl = beamIntervalGlsl.BEAM_INTERVAL_GLSL;
    assert.equal(count(glsl, 'float sfSegmentedBeamScatter(vec3 density, float segment)'), 1);
    assert.equal(count(glsl, 'float sfUniformBeamScatter(float density, float metres)'), 1);
    assert.ok(glsl.indexOf('sfUniformBeamScatter') < glsl.indexOf('sfSegmentedBeamScatter'));
    assert.match(glsl, /vec3 tau = 0\.18 \* density \* segment;/);
    assert.match(glsl, /lessThan\(tau, vec3\(0\.02\)\)/);
  });

  it('Cinematic bloom radius is raised to 0.55 only when effects are on, and both bloom users read the raised value', () => {
    const source = readFileSync(join(REPO_ROOT, 'src', 'engine', 'cinematicPipeline.ts'), 'utf8').replace(/\r\n/g, '\n');
    assert.equal(
      count(source, 'const bloomRadius = look.enabled && !look.reducedEffects && !look.trueColour ? Math.max(look.bloomRadius, 0.55) : look.bloomRadius;'),
      1,
    );
    // The only other mentions of look.bloomRadius are inside that line; the two users take the local value.
    assert.equal(count(source, 'look.bloomRadius'), 2);
    assert.equal(count(source, 'this.bloomPass.radius = bloomRadius;'), 1);
  });

  it('Contact AO uses a wider, softer shadow and its blur limit follows the strength cap', () => {
    assert.equal(contactAoPass.CONTACT_AO_RADIUS_M, 1.1);
    assert.equal(contactAoPass.CONTACT_AO_MAX_STRENGTH, 0.6);
    assert.equal(contactAoPass.CONTACT_AO_DEFAULT_STRENGTH, 0.55);
    assert.equal(contactAoPass.CONTACT_AO_TAPS, 8);
    assert.ok(contactAoPass.CONTACT_AO_DEFAULT_STRENGTH <= contactAoPass.CONTACT_AO_MAX_STRENGTH);
    assert.match(contactAoPass.CONTACT_AO_FRAG, /clamp\(radiusUv, uInvRes \* 1\.5, vec2\(0\.11\)\)/);
    assert.doesNotMatch(contactAoPass.CONTACT_AO_FRAG, /vec2\(0\.075\)/);
    assert.match(contactAoPass.CONTACT_AO_FRAG, /min\(uAoParams\.w, 0\.60\)/);
    // The blur may not lift the occlusion above the cap, or the old 0.55 limit would hide the change.
    assert.match(contactAoPass.CONTACT_AO_BLUR_FRAG, /clamp\(sum \/ max\(1e-4, weightSum\), 0\.40, 1\.0\)/);
    assert.doesNotMatch(contactAoPass.CONTACT_AO_BLUR_FRAG, /clamp\(sum \/ max\(1e-4, weightSum\), 0\.55, 1\.0\)/);
  });
});
