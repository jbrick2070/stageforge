import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';

function parseGlbJson(buf) {
  expect(buf.readUInt32LE(0)).toBe(0x46546c67); // 'glTF'
  expect(buf.readUInt32LE(4)).toBe(2);
  const chunkLen = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  expect(chunkType).toBe(0x4e4f534a); // 'JSON'
  return JSON.parse(buf.subarray(20, 20 + chunkLen).toString('utf8'));
}

function mulMat4(a, b) {
  const out = new Array(16).fill(0);
  for (let col = 0; col < 4; col++) {
    for (let row = 0; row < 4; row++) {
      let s = 0;
      for (let k = 0; k < 4; k++) s += a[k * 4 + row] * b[col * 4 + k];
      out[col * 4 + row] = s;
    }
  }
  return out;
}

function nodeLocalMatrix(n) {
  if (n.matrix && n.matrix.length === 16) return n.matrix;
  const [tx, ty, tz] = n.translation ?? [0, 0, 0];
  const [qx, qy, qz, qw] = n.rotation ?? [0, 0, 0, 1];
  const [sx, sy, sz] = n.scale ?? [1, 1, 1];
  const x2 = qx + qx, y2 = qy + qy, z2 = qz + qz;
  const xx = qx * x2, xy = qx * y2, xz = qx * z2;
  const yy = qy * y2, yz = qy * z2, zz = qz * z2;
  const wx = qw * x2, wy = qw * y2, wz = qw * z2;
  return [
    (1 - (yy + zz)) * sx, (xy + wz) * sx, (xz - wy) * sx, 0,
    (xy - wz) * sy, (1 - (xx + zz)) * sy, (yz + wx) * sy, 0,
    (xz + wy) * sz, (yz - wx) * sz, (1 - (xx + yy)) * sz, 0,
    tx, ty, tz, 1,
  ];
}

function computeGlbBounds(gltf) {
  const nodes = gltf.nodes ?? [];
  const meshes = gltf.meshes ?? [];
  const accessors = gltf.accessors ?? [];
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];

  const parent = new Array(nodes.length).fill(-1);
  nodes.forEach((n, i) => {
    for (const c of n.children ?? []) parent[c] = i;
  });

  const world = new Map();
  function getWorld(i) {
    if (world.has(i)) return world.get(i);
    const local = nodeLocalMatrix(nodes[i]);
    const m = parent[i] >= 0 ? mulMat4(getWorld(parent[i]), local) : local;
    world.set(i, m);
    return m;
  }

  nodes.forEach((n, i) => {
    if (n.mesh === undefined) return;
    const mesh = meshes[n.mesh];
    if (!mesh) return;
    const m = getWorld(i);
    for (const prim of mesh.primitives ?? []) {
      const posIdx = prim.attributes?.POSITION;
      if (posIdx === undefined) continue;
      const acc = accessors[posIdx];
      if (!acc?.min || !acc?.max) continue;
      for (const x of [acc.min[0], acc.max[0]]) {
        for (const y of [acc.min[1], acc.max[1]]) {
          for (const z of [acc.min[2], acc.max[2]]) {
            const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
            const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
            const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
            if (wx < min[0]) min[0] = wx;
            if (wy < min[1]) min[1] = wy;
            if (wz < min[2]) min[2] = wz;
            if (wx > max[0]) max[0] = wx;
            if (wy > max[1]) max[1] = wy;
            if (wz > max[2]) max[2] = wz;
          }
        }
      }
    }
  });

  return {
    width: max[0] - min[0],
    height: max[1] - min[1],
    depth: max[2] - min[2],
    min,
    max,
  };
}

function countRoles(gltf) {
  const nodes = gltf.nodes ?? [];
  const names = nodes.map((n) => n.name ?? '');
  return {
    hasVenue: names.includes('Venue'),
    trusses: names.filter((n) => /truss/i.test(n) && n !== 'Truss').length || names.filter((n) => /truss/i.test(n)).length,
    movingLights: names.filter((n) => /^Fixture[_ ]/i.test(n) || /moving|beam|wash|spot/i.test(n) && n.startsWith('Fixture')).length,
    screens: names.filter((n) => /LED|Screen/i.test(n)).length,
    names,
  };
}

function countByRigRoles(gltf, movingGroupIds) {
  const nodes = gltf.nodes ?? [];
  const idSet = new Set(movingGroupIds);
  let movingLights = 0;
  let trusses = 0;
  let screens = 0;
  for (const n of nodes) {
    const nm = n.name ?? '';
    if (idSet.has(n.extras?.groupId)) movingLights++;
    if (nm === 'Truss structure') trusses++;
    if (/LED wall|LED wing|side screen/i.test(nm)) screens++;
  }
  return { movingLights, trusses, screens };
}

test('Sprint 180: 3D stage, no room exports .stage.glb without Venue and matches fixture/truss/screen counts', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto('/?probe&no-sw&ui=focused');
  await expect.poll(() => page.evaluate(() => typeof window.stageforgeProbe?.graphicsProbe === 'function')).toBe(true);
  await page.getByTestId('mode-rail-watch').click();
  await page.getByTestId('cinema-build').click();
  await expect(page.getByTestId('easy-build-panel')).toBeVisible();
  await page.getByTestId('easy-kit-club').click();
  await expect.poll(() => page.evaluate(() => window.stageforgeProbe.rig().trussPods.length)).toBeGreaterThan(0);

  const movingGroupIds = await page.evaluate(() =>
    window.stageforgeProbe.rig().trussPods
      .flatMap((p) => p.fixtures)
      .filter((f) => f.type === 'beam' || f.type === 'wash')
      .map((f) => f.id)
  );

  await page.getByRole('button', { name: 'Show files', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Show files' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Audience and lighting preview are excluded/)).toBeVisible();

  const stageDownloadPromise = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '3D stage, no room GLB' }).click();
  const stageDownload = await stageDownloadPromise;
  expect(stageDownload.suggestedFilename()).toMatch(/\.stage\.glb$/);
  const stagePath = await stageDownload.path();
  const stageGltf = parseGlbJson(readFileSync(stagePath));

  const fullDownloadPromise = page.waitForEvent('download');
  await dialog.getByRole('button', { name: '3D scene GLB' }).click();
  const fullDownload = await fullDownloadPromise;
  expect(fullDownload.suggestedFilename()).toMatch(/\.glb$/);
  expect(fullDownload.suggestedFilename()).not.toMatch(/\.stage\.glb$/);
  const fullPath = await fullDownload.path();
  const fullGltf = parseGlbJson(readFileSync(fullPath));

  const stageNames = (stageGltf.nodes ?? []).map((n) => n.name ?? '');
  const fullNames = (fullGltf.nodes ?? []).map((n) => n.name ?? '');

  expect(stageNames).not.toContain('Venue');
  expect(fullNames).toContain('Venue');

  const stageRoles = countByRigRoles(stageGltf, movingGroupIds);
  const fullRoles = countByRigRoles(fullGltf, movingGroupIds);
  expect(stageRoles.movingLights).toBeGreaterThan(0);
  expect(stageRoles.trusses).toBeGreaterThan(0);
  expect(stageRoles.screens).toBeGreaterThan(0);
  expect(stageRoles.movingLights).toBe(fullRoles.movingLights);
  expect(stageRoles.trusses).toBe(fullRoles.trusses);
  expect(stageRoles.screens).toBe(fullRoles.screens);

  const bounds = computeGlbBounds(stageGltf);
  console.log(`Club .stage.glb bounds: width=${bounds.width.toFixed(2)}m, depth=${bounds.depth.toFixed(2)}m, height=${bounds.height.toFixed(2)}m`);
  console.log(`Role counts: stage=${JSON.stringify(stageRoles)}, full=${JSON.stringify(fullRoles)}`);
  expect(bounds.width).toBeGreaterThan(0);
  expect(bounds.width).toBeLessThan(60);
  expect(bounds.depth).toBeLessThan(60);
});
