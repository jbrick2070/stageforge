import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { after, before, describe, it } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

describe('Sprint 142: LedWallGlow headset edge glow', () => {
  let server;
  let mod;

  before(async () => {
    server = await createServer({
      configFile: false,
      server: { middlewareMode: true, hmr: false, ws: false, watch: null },
      appType: 'custom',
      logLevel: 'error',
      optimizeDeps: { noDiscovery: true },
    });
    mod = await server.ssrLoadModule('/src/engine/ledWallGlow.ts');
  });

  after(async () => {
    await server?.close();
  });

  it('starts hidden with one 2-triangle preview mesh, responds to place/update/blackout/clear, and disposes cleanly', () => {
    const scene = new THREE.Scene();
    const glow = new mod.LedWallGlow(scene);
    assert.equal(scene.children.length, 1);
    assert.equal(glow.mesh.visible, false);
    assert.equal(glow.geometry.index.count / 3, 2);
    assert.equal(glow.mesh.userData.exportRole, 'preview');
    assert.equal(glow.mesh.userData.noBatch, true);
    assert.equal(glow.mesh.renderOrder, 13);
    assert.equal(glow.material.transparent, true);
    assert.equal(glow.material.depthTest, true);
    assert.equal(glow.material.depthWrite, false);
    assert.equal(glow.material.blending, THREE.AdditiveBlending);
    assert.equal(glow.material.toneMapped, true);

    const red = new THREE.Color(1, 0, 0);
    const blue = new THREE.Color(0, 0, 1);
    glow.update(red, blue, 0.8, false);
    assert.equal(glow.mesh.visible, false, 'stays hidden before place()');

    glow.place(0, 4, -5, Math.PI / 2, 12, 6);
    assert.equal(glow.mesh.visible, false, 'stays hidden until update() with positive level');
    assert.ok(Math.abs(glow.mesh.position.x - 0.12) < 1e-6);
    assert.ok(Math.abs(glow.mesh.position.z - (-5)) < 1e-6);
    assert.equal(glow.mesh.scale.x, 15.6);
    assert.equal(glow.mesh.scale.y, 9.6);

    glow.update(red, blue, 0.8, false);
    assert.equal(glow.mesh.visible, true);
    assert.equal(glow.material.uniforms.uLevel.value, 0.8);
    assert.ok(Math.abs(glow.material.uniforms.uColor.value.r - 0.5) < 1e-6);
    assert.ok(Math.abs(glow.material.uniforms.uColor.value.g) < 1e-6);
    assert.ok(Math.abs(glow.material.uniforms.uColor.value.b - 0.5) < 1e-6);

    glow.update(red, blue, 0.8, true);
    assert.equal(glow.mesh.visible, false, 'blackout hides immediately');
    assert.equal(glow.material.uniforms.uLevel.value, 0);

    glow.update(red, blue, 0.5, false);
    assert.equal(glow.mesh.visible, true);
    glow.update(red, blue, 0, false);
    assert.equal(glow.mesh.visible, false, 'level 0 hides immediately');

    glow.update(red, blue, Number.NaN, false);
    assert.equal(glow.mesh.visible, false, 'NaN level hides immediately');

    glow.update(red, blue, 0.5, false);
    assert.equal(glow.mesh.visible, true);
    glow.clear();
    assert.equal(glow.mesh.visible, false, 'clear hides immediately');
    glow.update(red, blue, 0.8, false);
    assert.equal(glow.mesh.visible, false, 'remains hidden after clear until next place()');

    glow.dispose();
    assert.equal(scene.children.length, 0);
    glow.dispose();
  });

  it('StageEngine lazy-loads LedWallGlow only when xrShowLighting is set, registers it in xr-lazy-modules, and skips Signal Tower', async () => {
    const src = readFileSync('src/engine/StageEngine.ts', 'utf8');
    assert.match(src, /if \(this\.xrShowLighting\) \{\s*void import\('\.\/ledWallGlow'\)/);
    assert.match(src, /this\.glareSystem\.setHeadset\(Boolean\(this\.xrShowLighting\)\);/);
    assert.match(src, /if \(this\.xrShowLighting && !this\.signalTower && !placement\.pitch && !placement\.roll\)/);
    assert.match(src, /if \(this\.xrShowLighting && !this\.signalTower\) \{/);
    const { XR_LAZY_PRECACHE_MODULES } = await import('../scripts/xr-lazy-modules.mjs');
    assert.ok(XR_LAZY_PRECACHE_MODULES.some((entry) => entry.id === 'ledWallGlow' && entry.facadeSuffix === '/src/engine/ledWallGlow.ts'));
  });
});
