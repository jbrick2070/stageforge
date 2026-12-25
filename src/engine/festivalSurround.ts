import * as THREE from 'three';
import { withExportRole } from './exportRole';

export const FESTIVAL_GROUND_FADE_NAME = 'Festival ground fade';
export const FESTIVAL_TREE_LINE_NAME = 'Festival tree line';

function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Adds the Festival night ground fade and seeded silhouette tree line beneath `sky`,
 * matching the sky's house-fade multiplier (`stars.material.color.b`) and preview export role.
 * Agreed exception: follows the sky rather than blackout.
 */
export function addFestivalSurround(
  sky: THREE.Mesh,
  stars: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>,
): void {
  if (sky.getObjectByName(FESTIVAL_GROUND_FADE_NAME) || sky.getObjectByName(FESTIVAL_TREE_LINE_NAME)) {
    return;
  }

  // 1. Ground fade ring: smooth alpha from 0 at r=40 m to 1 at r=68 m, extending to 106 m.
  const ringGeo = new THREE.RingGeometry(40, 106, 64, 6);
  ringGeo.rotateX(-Math.PI / 2);
  const ringPos = ringGeo.getAttribute('position');
  const ringColors = new Float32Array(ringPos.count * 4);
  const fadeRgb = new THREE.Color(0x344765);
  for (let i = 0; i < ringPos.count; i++) {
    const x = ringPos.getX(i);
    const z = ringPos.getZ(i);
    const r = Math.hypot(x, z);
    const alpha = THREE.MathUtils.smoothstep(r, 40, 68);
    const off = i * 4;
    ringColors[off] = fadeRgb.r;
    ringColors[off + 1] = fadeRgb.g;
    ringColors[off + 2] = fadeRgb.b;
    ringColors[off + 3] = alpha;
  }
  ringGeo.setAttribute('color', new THREE.BufferAttribute(ringColors, 4));
  const ringMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  });
  const groundFade = withExportRole(new THREE.Mesh(ringGeo, ringMat), 'preview');
  groundFade.name = FESTIVAL_GROUND_FADE_NAME;
  groundFade.position.y = 0.03;
  groundFade.renderOrder = -1;
  groundFade.userData.noBatch = true;
  groundFade.onBeforeRender = () => {
    ringMat.color.setScalar(stars.material.color.b);
  };
  sky.add(groundFade);

  // 2. Tree line silhouette strip at r=100 m (128 segments, top 6..14 m, deterministic seed).
  const segs = 128;
  const radius = 100;
  const rng = seeded(0x46e5717a);
  const heights = new Float32Array(segs);
  for (let i = 0; i < segs; i++) {
    const ridge = Math.sin((i / segs) * Math.PI * 10) * 1.4 + Math.cos((i / segs) * Math.PI * 6) * 1.1;
    heights[i] = THREE.MathUtils.clamp(9.5 + ridge + (rng() - 0.5) * 4.5, 6, 14);
  }
  const treePositions = new Float32Array((segs + 1) * 2 * 3);
  const treeColors = new Float32Array((segs + 1) * 2 * 3);
  const treeIndices: number[] = [];
  const treeRgb = new THREE.Color(0x080b14);
  for (let i = 0; i <= segs; i++) {
    const idx = i % segs;
    const angle = (idx / segs) * Math.PI * 2;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    const topY = heights[idx];
    const bOff = i * 2 * 3;
    treePositions[bOff] = x;
    treePositions[bOff + 1] = 0;
    treePositions[bOff + 2] = z;
    treePositions[bOff + 3] = x;
    treePositions[bOff + 4] = topY;
    treePositions[bOff + 5] = z;
    treeRgb.toArray(treeColors, bOff);
    treeRgb.toArray(treeColors, bOff + 3);
    if (i < segs) {
      const a = i * 2;
      const b = a + 1;
      const c = a + 2;
      const d = a + 3;
      treeIndices.push(a, c, b, b, c, d);
    }
  }
  const treeGeo = new THREE.BufferGeometry();
  treeGeo.setAttribute('position', new THREE.BufferAttribute(treePositions, 3));
  treeGeo.setAttribute('color', new THREE.BufferAttribute(treeColors, 3));
  treeGeo.setIndex(treeIndices);
  const treeMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    side: THREE.DoubleSide,
    fog: false,
    toneMapped: false,
  });
  const treeLine = withExportRole(new THREE.Mesh(treeGeo, treeMat), 'preview');
  treeLine.name = FESTIVAL_TREE_LINE_NAME;
  treeLine.renderOrder = -1;
  treeLine.userData.noBatch = true;
  treeLine.onBeforeRender = () => {
    treeMat.color.setScalar(stars.material.color.b);
  };
  sky.add(treeLine);
}
