import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false },
  appType: 'custom',
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());

const { clipSegmentNearCamera, formatPieceOffset, screenToPlane } = await vite.ssrLoadModule(
  '/src/data/easyPieceView.ts',
);

function makeProjector(pose, width = 1280, height = 800, fovDeg = 50) {
  const fx = pose.target[0] - pose.position[0];
  const fy = pose.target[1] - pose.position[1];
  const fz = pose.target[2] - pose.position[2];
  const fLen = Math.hypot(fx, fy, fz);
  const f = [fx / fLen, fy / fLen, fz / fLen];
  const rx = -f[2];
  const rz = f[0];
  const rLen = Math.hypot(rx, rz);
  const r = [rx / rLen, 0, rz / rLen];
  const u = [r[1] * f[2] - r[2] * f[1], r[2] * f[0] - r[0] * f[2], r[0] * f[1] - r[1] * f[0]];
  const F = height / (2 * Math.tan(((fovDeg * Math.PI) / 180) / 2));

  return (x, y, z) => {
    const vx = x - pose.position[0];
    const vy = y - pose.position[1];
    const vz = z - pose.position[2];
    const depth = vx * f[0] + vy * f[1] + vz * f[2];
    if (depth <= 0.01) return null;
    const cx = vx * r[0] + vy * r[1] + vz * r[2];
    const cy = vx * u[0] + vy * u[1] + vz * u[2];
    return {
      x: width / 2 + (cx / depth) * F,
      y: height / 2 - (cy / depth) * F,
    };
  };
}

test('screenToPlane recovers projected world points within 0.02 m across three camera poses', () => {
  const poses = [
    { position: [0, 8, 20], target: [0, 1.2, 0] },
    { position: [14, 10, 16], target: [0, 1.0, 0] },
    { position: [-12, 6, 14], target: [2, 1.5, -1] },
  ];
  const points = Array.from({ length: 20 }, (_, i) => ({
    x: -8 + (i % 5) * 4,
    z: -3 + Math.floor(i / 5) * 2.5,
  }));
  const planeY = 1.6;

  for (const pose of poses) {
    const proj = makeProjector(pose);
    for (const pt of points) {
      const sp = proj(pt.x, planeY, pt.z);
      assert.ok(sp);
      const hit = screenToPlane(proj, pose, sp.x, sp.y, planeY);
      assert.ok(hit, `Expected hit for ${JSON.stringify(pt)} in pose ${JSON.stringify(pose)}`);
      assert.ok(
        Math.hypot(hit.x - pt.x, hit.z - pt.z) <= 0.02,
        `Recovered ${JSON.stringify(hit)} far from ${JSON.stringify(pt)}`,
      );
    }
  }
});

test('screenToPlane rejects rays above horizon and cameras looking straight down', () => {
  const normalPose = { position: [0, 6, 20], target: [0, 2, 0] };
  const normalProj = makeProjector(normalPose);
  // Way above the horizon
  assert.equal(screenToPlane(normalProj, normalPose, 640, 20, 1.0), null);

  // Looking straight down
  const topDownPose = { position: [0, 20, 0], target: [0, 0, 0] };
  assert.equal(screenToPlane(() => ({ x: 640, y: 400 }), topDownPose, 640, 400, 1.0), null);
});

test('screenToPlane reports a too-shallow ray while preserving valid intersections', () => {
  const pose = { position: [0, 1.6, 35], target: [0, 0.9, 0] };
  const project = makeProjector(pose);
  const shallow = project(1, 1.2, 2);
  let reported = 0;
  const onShallow = () => { reported++; };
  assert.equal(screenToPlane(project, pose, shallow.x, shallow.y, 1.2, onShallow), null);
  assert.equal(reported, 1);

  const steep = project(1, 1.2, 30);
  const hit = screenToPlane(project, pose, steep.x, steep.y, 1.2, onShallow);
  assert.ok(hit && Math.hypot(hit.x - 1, hit.z - 30) < 0.02);
  assert.equal(reported, 1);
});

test('clipSegmentNearCamera clips edges crossing behind the camera and formatPieceOffset prints plain offsets', () => {
  const pose = { position: [0, 2, 10], target: [0, 2, 0] };
  assert.equal(clipSegmentNearCamera(pose, [0, 2, 12], [0, 2, 11], 0.5), null);
  const clipped = clipSegmentNearCamera(pose, [0, 2, 12], [0, 2, 0], 0.5);
  assert.ok(clipped);
  assert.ok(Math.abs(clipped[0][2] - 9.5) < 1e-6);

  assert.equal(formatPieceOffset(2.5, 1), '2.5 m right, 1 m front');
  assert.equal(formatPieceOffset(-3, -2.5), '3 m left, 2.5 m back');
  assert.equal(formatPieceOffset(0, 0), 'centre');
});
