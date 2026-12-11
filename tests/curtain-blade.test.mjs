import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { createServer } from 'vite';

let server;
let curtainMod;
let pixelFxMod;
let multiCellMod;
let fixtureModelsMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  curtainMod = await server.ssrLoadModule('/src/engine/curtainBladeBatch.ts');
  pixelFxMod = await server.ssrLoadModule('/src/engine/pixelFxEngine.ts');
  multiCellMod = await server.ssrLoadModule('/src/engine/multiCellFaces.ts');
  fixtureModelsMod = await server.ssrLoadModule('/src/engine/fixtureModels.ts');
});

after(async () => {
  if (server) await server.close();
});

describe('B2 Commit 6: CurtainBladeBatch (1 draw/view, 40 tris/bar, cap 64, 0 textures) & Multi-Cell Layouts', () => {
  it('enforces exact 40 triangles/bar, capacity 64, <= 12/16 WebGL2 vertex locations, zero textures, and immediate blackout suppression', () => {
    const batch = new curtainMod.CurtainBladeBatch();
    assert.equal(batch.capacity, 64);
    assert.equal(curtainMod.CURTAIN_BLADE_TRIS_PER_BAR, 40);
    assert.equal(fixtureModelsMod.countTriangles(batch.mesh.geometry), 40, 'Normalized blade geometry must be exact 40 tris');

    // Verify vertex attribute location count <= 15/16 (pos/norm/uv 3 + 9 instanced = 12)
    const attrs = Object.keys(batch.mesh.geometry.attributes);
    assert.equal(attrs.length, 12, 'CurtainBladeBatch must use 12/16 WebGL2 vertex attribute locations');
    assert.ok(attrs.includes('instZones'));
    assert.ok(attrs.includes('instCells0'));
    assert.ok(attrs.includes('instCells1'));

    // Zero texture uniforms on curtain blade material
    for (const u of Object.values(batch.mesh.material.uniforms)) {
      assert.ok(!(u.value && u.value.isTexture), 'CurtainBladeBatch must add zero textures');
    }

    // Verify GLSL contains mvPosition before clipping_planes_vertex, highp packed unpack, near-eye fade, and direct-output tail
    assert.match(curtainMod.CURTAIN_BLADE_VERT, /vec4 mvPosition = viewMatrix \* vec4\(world, 1\.0\);/);
    assert.match(curtainMod.CURTAIN_BLADE_VERT, /#include <clipping_planes_vertex>/);
    assert.match(curtainMod.CURTAIN_BLADE_FRAG, /float unpackCellByte\(highp float p, int lane\)/);
    assert.match(curtainMod.CURTAIN_BLADE_FRAG, /nearEyeFade/);
    assert.match(curtainMod.CURTAIN_BLADE_FRAG, /#include <tonemapping_fragment>/);

    // Push 70 bars -> clamps strictly to capacity 64 (2,560 submitted tris, 1 draw)
    const zones = new Float32Array([1, 0.8, 0.5, 0.2]);
    const c0 = new Float32Array(4);
    const c1 = new Float32Array(4);
    pixelFxMod.packPixelCellsFloat32(new Float32Array(20).fill(0.75), 20, c0, c1);

    batch.beginFrame();
    let accepted = 0;
    for (let i = 0; i < 70; i++) {
      if (batch.pushBar({
        originX: i, originY: 10, originZ: 0,
        rightX: 1, rightY: 0, rightZ: 0,
        dirX: 0, dirY: -12, dirZ: 0,
        nearWidthScale: 0.94, farWidthScale: 1.5, softness: 1.5, haze: 0.78,
        colorR: 0, colorG: 0.9, colorB: 1,
        intensity: 1, seed: i * 0.1, timeSec: 1.0,
        zones, packedCells0: c0, packedCells1: c1,
      })) accepted++;
    }
    assert.equal(accepted, 64, 'Capacity must cap cleanly at 64 bars');
    batch.commit(false);
    assert.equal(batch.mesh.visible, true);
    assert.equal(batch.mesh.geometry.instanceCount, 64);
    assert.deepEqual(batch.getStats(), {
      capacity: 64,
      activeBars: 64,
      trianglesPerBar: 40,
      submittedTriangles: 2560,
    });

    // Blackout immediately hides the curtain batch and zeroes instanceCount
    batch.commit(true);
    assert.equal(batch.mesh.visible, false);
    assert.equal(batch.mesh.geometry.instanceCount, 0);
    assert.equal(batch.getStats().activeBars, 0);
    batch.dispose();
  });

  it('preserves exact catalog multi-cell layouts (X4=20, PXL=16, Aura XIP=7+12, Spiider=19, Rogue=7, JDC1=12+12, Aura XB=0)', () => {
    assert.equal(multiCellMod.buildLocalCellLayout('glp-impression-x4-bar-20', 1.0, 0.14).length, 20);
    assert.equal(multiCellMod.buildLocalCellLayout('chauvet-colorado-pxl-bar-16', 1.0, 0.14).length, 16);
    const xip = multiCellMod.buildLocalCellLayout('martin-mac-aura-xip', 0.35, 0.35);
    assert.equal(xip.length, 19);
    assert.equal(xip.filter((c) => c.group === 'beam').length, 7);
    assert.equal(xip.filter((c) => c.group === 'aura').length, 12);
    assert.equal(multiCellMod.buildLocalCellLayout('robe-spiider', 0.4, 0.4).length, 19);
    assert.equal(multiCellMod.buildLocalCellLayout('chauvet-rogue-r1-beamwash', 0.3, 0.3).length, 7);
    const jdc = multiCellMod.buildLocalCellLayout('glp-jdc1', 0.39, 0.21);
    assert.equal(jdc.length, 24);
    assert.equal(jdc.filter((c) => c.group === 'strobe-tube').length, 12);
    assert.equal(jdc.filter((c) => c.group === 'rgb-plate').length, 12);
    assert.equal(multiCellMod.buildLocalCellLayout('martin-mac-aura-xb', 0.35, 0.35).length, 0);
  });
});
