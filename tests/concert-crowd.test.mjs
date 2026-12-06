import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import * as THREE from 'three';
import { createServer } from 'vite';

let server;
let archetypesMod;
let modelsMod;

before(async () => {
  server = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'error',
  });
  archetypesMod = await server.ssrLoadModule('/src/engine/concertCrowdArchetypes.ts');
  modelsMod = await server.ssrLoadModule('/src/data/crowdModels.ts');
});

after(async () => {
  await server?.close();
});

describe('B3 Commit 1: Single-batch indexed 224-triangle concert crowd template & continuous animated bounds', () => {
  it('builds an indexed 224-triangle template with exact 13-location attribute layout and zero unused uv/instanceColor', () => {
    const geo = archetypesMod.buildConcertTemplateGeometry();
    try {
      const index = geo.getIndex();
      assert.ok(index, 'template geometry must be indexed');
      assert.equal(index.count % 3, 0);
      assert.equal(index.count / 3, 224, 'exact 140 body + 48 arms + 24 hood + 12 phone = 224 triangles');

      assert.equal(geo.getAttribute('uv'), undefined, 'must not allocate unused uv');
      assert.equal(geo.getAttribute('instanceColor'), undefined, 'must not allocate unused instanceColor');

      assert.ok(geo.getAttribute('position'));
      assert.ok(geo.getAttribute('normal'));
      assert.ok(geo.getAttribute('color'));
      assert.equal(geo.getAttribute('crowdArmPart').itemSize, 4);
      assert.equal(geo.getAttribute('crowdSurface').itemSize, 2);

      // Verify all 5 part codes and phone screen mask exist.
      const armPart = geo.getAttribute('crowdArmPart');
      const surface = geo.getAttribute('crowdSurface');
      const partsSeen = new Set();
      let screenVerts = 0;
      for (let i = 0; i < armPart.count; i++) {
        partsSeen.add(armPart.getX(i));
        if (surface.getY(i) > 0.5) screenVerts++;
      }
      assert.deepEqual([...partsSeen].sort((a, b) => a - b), [0, 1, 2, 3, 4]);
      assert.ok(screenVerts > 0, 'embedded phone screen faces must carry screenMask = 1');

      // Populate per-instance attributes and verify exact 13-location budget:
      // position(1)+normal(1)+color(1)+crowdArmPart(1)+crowdSurface(1) + instanceMatrix(4) + crowdDancer(1) + crowdArchetype(1) + crowdSkinColor(1) + crowdClothingColor(1) = 13
      const codes = archetypesMod.populateConcertTemplateInstanceAttributes(geo, [
        { id: 'a', phone: false },
        { id: 'b', phone: true },
        { id: 'c', archetype: 'hoodie-one-arm' },
      ]);
      assert.equal(codes.length, 3);
      assert.equal(codes[1], 3, 'authored phone occupant must receive phone-recording archetype');
      assert.equal(codes[2], 2, 'explicit hoodie archetype preserved');
      assert.equal(geo.getAttribute('instanceColor'), undefined);
      assert.equal(geo.getAttribute('crowdArchetype').itemSize, 1);
      assert.equal(geo.getAttribute('crowdSkinColor').itemSize, 3);
      assert.equal(geo.getAttribute('crowdClothingColor').itemSize, 3);

      const perVertexLocs = Object.keys(geo.attributes).filter((k) => !geo.attributes[k].isInstancedBufferAttribute).length;
      const instancedLocs = Object.keys(geo.attributes).filter((k) => geo.attributes[k].isInstancedBufferAttribute).length;
      // +4 for instanceMatrix + 1 for crowdDancer = 13 total WebGL2 vertex locations
      assert.equal(perVertexLocs + instancedLocs + 4 + 1, 13);
    } finally {
      geo.dispose();
    }
  });

  it('passes continuous animated-bounds admission for human-v1 and human-v2 and rejects tighter envelopes', () => {
    const geo = archetypesMod.buildConcertTemplateGeometry();
    try {
      const bounds = archetypesMod.validateConcertTemplateAdmission(geo, [
        'stageforge-human-v1',
        'stageforge-human-v2',
      ], 1.12);
      assert.ok(bounds.minY >= -0.001, `minY ${bounds.minY} must not dip below floor`);
      assert.ok(
        bounds.maxRadiusM <= modelsMod.STAGEFORGE_HUMAN_V2.poses.standing.clearanceRadiusM,
        `animated radius ${bounds.maxRadiusM} m must stay <= human-v2 0.34 m`,
      );
      assert.ok(
        bounds.scaledMaxY <= modelsMod.STAGEFORGE_HUMAN_V2.poses.standing.maxHeightM,
        `animated scaledMaxY ${bounds.scaledMaxY} m must stay <= human-v2 2.02 m`,
      );
      assert.ok(
        bounds.scaledMaxY <= modelsMod.STAGEFORGE_HUMAN_V1.poses.standing.maxHeightM,
        `animated scaledMaxY ${bounds.scaledMaxY} m must stay <= human-v1 2.15 m`,
      );

      // Verify rejection when a tighter envelope (e.g. moth 0.30 m clearance) is tested against the template
      assert.throws(
        () => archetypesMod.validateConcertTemplateAdmission(geo, ['stageforge-moth-v1'], 1.12),
        /exceeds stageforge-moth-v1/i,
      );

      // Verify hood collapses to pivot for non-hoodie archetypes and phone collapses for non-phone archetypes.
      const pos = geo.getAttribute('position');
      const norm = geo.getAttribute('normal');
      const armPart = geo.getAttribute('crowdArmPart');
      const outPos = [0, 0, 0];
      const outNorm = [0, 1, 0];
      for (let i = 0; i < pos.count; i++) {
        const partCode = armPart.getX(i);
        if (partCode === 3) {
          archetypesMod.deformConcertTemplateVertex(
            pos.getX(i), pos.getY(i), pos.getZ(i),
            norm.getX(i), norm.getY(i), norm.getZ(i),
            partCode, armPart.getY(i), armPart.getZ(i), armPart.getW(i),
            0, 1, 1, 0.5, outPos, outNorm,
          );
          assert.equal(outPos[0], armPart.getY(i));
          assert.equal(outPos[1], armPart.getZ(i));
          assert.equal(outPos[2], armPart.getW(i));
        }
        if (partCode === 4) {
          archetypesMod.deformConcertTemplateVertex(
            pos.getX(i), pos.getY(i), pos.getZ(i),
            norm.getX(i), norm.getY(i), norm.getZ(i),
            partCode, armPart.getY(i), armPart.getZ(i), armPart.getW(i),
            1, 1, 1, 0.5, outPos, outNorm,
          );
          assert.equal(outPos[0], armPart.getY(i));
          assert.equal(outPos[1], armPart.getZ(i));
          assert.equal(outPos[2], armPart.getW(i));
        }
      }
    } finally {
      geo.dispose();
    }
  });
});
