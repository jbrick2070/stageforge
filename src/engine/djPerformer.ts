import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { withExportRole } from './exportRole';
import type { DemoPosition } from '../data/demoShow';

const UPPER = 0.32;
const FORE = 0.36;
const up = new THREE.Vector3(0, 1, 0);
const dir = new THREE.Vector3();
const side = new THREE.Vector3();

export function solveTwoBone(shoulder: THREE.Vector3, target: THREE.Vector3, l1: number, l2: number, pole: THREE.Vector3, outElbow: THREE.Vector3, outHand: THREE.Vector3): void {
  dir.subVectors(target, shoulder);
  const d = Math.min(Math.max(dir.length(), 1e-4), l1 + l2 - 0.01);
  dir.normalize();
  const a = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
  const h = Math.sqrt(Math.max(l1 * l1 - a * a, 0));
  side.copy(pole).addScaledVector(dir, -pole.dot(dir)).normalize();
  outElbow.copy(shoulder).addScaledVector(dir, a).addScaledVector(side, h);
  outHand.copy(shoulder).addScaledVector(dir, d);
}

export function djArmRaise(pos: Pick<DemoPosition, 'sectionId' | 'sectionBars' | 'barInSection'> | undefined): number {
  return pos && (pos.sectionId === 'drop' || pos.sectionId === 'finale') && pos.sectionBars >= 4 && pos.barInSection < 2 ? 1 : 0;
}

/** A rounded tube made by stretching a sphere. THREE.CapsuleGeometry would add 1.3 KB to the startup files, which hold all of three.js. */
function capsule(radius: number, length: number, capSegments: number, radialSegments: number): THREE.BufferGeometry {
  const geometry = new THREE.SphereGeometry(radius, radialSegments, capSegments * 2 + 1);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i++) position.setY(i, position.getY(i) + Math.sign(position.getY(i)) * length / 2);
  return geometry;
}

export function createDjPerformer(stripMat: THREE.MeshBasicMaterial) {
  const group = new THREE.Group();
  group.name = 'DJ performer';
  const body = new THREE.MeshStandardMaterial({ color: 0x232a3d, roughness: 0.62 });
  const helmet = new THREE.MeshStandardMaterial({ color: 0x3a4562, roughness: 0.35, metalness: 0.2 });
  const add = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = withExportRole(new THREE.Mesh(geometry, material), 'performer');
    mesh.userData.noBatch = true;
    parent.add(mesh);
    return mesh;
  };
  const chest = new THREE.Group(); chest.position.set(0, 0.95, -0.5); group.add(chest);
  const torso = capsule(0.17, 0.21, 4, 12); torso.scale(1.18, 1, 0.72); torso.translate(0, 0.28, 0);
  const shoulders = capsule(0.075, 0.26, 3, 10); shoulders.rotateZ(Math.PI / 2); shoulders.translate(0, 0.46, 0);
  const neck = new THREE.CylinderGeometry(0.055, 0.065, 0.12, 10, 1); neck.translate(0, 0.58, 0);
  add(chest, mergeGeometries([torso, shoulders, neck])!, body);
  const stripe = new THREE.BoxGeometry(0.30, 0.025, 0.02); stripe.translate(0, 0.36, 0.118); add(chest, stripe, stripMat);
  const head = new THREE.Group(); head.position.set(0, 0.60, 0); chest.add(head);
  const shell = new THREE.SphereGeometry(0.15, 16, 12); shell.scale(0.94, 1.08, 1); shell.translate(0, 0.15, 0);
  const cups = [-1, 1].map(s => { const c = new THREE.CylinderGeometry(0.075, 0.075, 0.05, 14); c.rotateZ(Math.PI / 2); c.translate(s * 0.155, 0.14, 0); return c; });
  const band = new THREE.TorusGeometry(0.17, 0.014, 6, 18, Math.PI); band.translate(0, 0.15, 0);
  add(head, mergeGeometries([shell, ...cups, band])!, helmet);
  const visor = new THREE.CylinderGeometry(0.152, 0.152, 0.055, 14, 1, true, -1.0, 2.0); visor.translate(0, 0.17, 0.004);
  const rings = [-1, 1].map(s => { const r = new THREE.TorusGeometry(0.052, 0.008, 5, 14); r.rotateY(Math.PI / 2); r.translate(s * 0.182, 0.14, 0); return r; });
  add(head, mergeGeometries([visor, ...rings])!, stripMat);
  // Both arms share one upper-arm shape and one forearm shape, so each pair is one instanced mesh: two draw calls for four limbs.
  const upperGeo = capsule(0.048, UPPER, 3, 8);
  const foreTube = new THREE.CylinderGeometry(0.034, 0.042, FORE, 8, 1);
  const hand = new THREE.SphereGeometry(0.05, 8, 6); hand.translate(0, FORE / 2, 0);
  const foreGeo = mergeGeometries([foreTube, hand])!;
  const limbs = (geometry: THREE.BufferGeometry) => {
    const mesh = withExportRole(new THREE.InstancedMesh(geometry, body, 2), 'performer');
    mesh.userData.noBatch = true;
    mesh.frustumCulled = false;
    group.add(mesh);
    return mesh;
  };
  const uppers = limbs(upperGeo);
  const fores = limbs(foreGeo);
  const arms = [1, -1].map((s, index) => ({ s, index, shoulder: new THREE.Vector3(s * 0.21, 1.41, -0.5), elbow: new THREE.Vector3(), hand: new THREE.Vector3(), target: new THREE.Vector3(), pole: new THREE.Vector3() }));
  const limbPos = new THREE.Vector3();
  const limbQuat = new THREE.Quaternion();
  const limbMatrix = new THREE.Matrix4();
  const unit = new THREE.Vector3(1, 1, 1);
  const place = (mesh: THREE.InstancedMesh, index: number, a: THREE.Vector3, b: THREE.Vector3) => {
    limbPos.addVectors(a, b).multiplyScalar(0.5);
    limbQuat.setFromUnitVectors(up, dir.subVectors(b, a).normalize());
    mesh.setMatrixAt(index, limbMatrix.compose(limbPos, limbQuat, unit));
  };
  let raise = 0;
  const update = ({ t, dt, beat, pos, reduced }: { t: number; dt: number; beat: number; pos?: DemoPosition; reduced: boolean }) => {
    const amp = reduced ? 0.35 : 1;
    const nod = Math.pow(0.5 + 0.5 * Math.cos(2 * Math.PI * beat), 2);
    head.rotation.x = 0.05 + 0.30 * nod * amp + 0.04 * Math.sin(t * 0.9);
    chest.rotation.x = 0.03 + 0.06 * nod * amp;
    chest.rotation.z = 0.04 * Math.sin(t * 1.7) * amp;
    raise += ((reduced ? 0 : djArmRaise(pos)) - raise) * (1 - Math.exp(-9 * dt));
    const right = arms[0], left = arms[1];
    right.target.set(0.18 + 0.04 * Math.sin(0.9 * t), 1.26, -0.06 + 0.02 * Math.sin(0.6 * t)); right.pole.set(0.6, -0.5, -0.4);
    left.target.set(THREE.MathUtils.lerp(-0.46, -0.32, raise), THREE.MathUtils.lerp(1.25 - 0.02 * nod * amp, 2.06, raise), THREE.MathUtils.lerp(-0.08, -0.44, raise));
    left.pole.set(THREE.MathUtils.lerp(-0.6, -0.9, raise), THREE.MathUtils.lerp(-0.5, 0.1, raise), THREE.MathUtils.lerp(-0.4, 0.2, raise));
    for (let i = 0; i < 2; i++) { const arm = arms[i]; solveTwoBone(arm.shoulder, arm.target, UPPER, FORE, arm.pole, arm.elbow, arm.hand); place(uppers, arm.index, arm.shoulder, arm.elbow); place(fores, arm.index, arm.elbow, arm.hand); }
    uppers.instanceMatrix.needsUpdate = true; fores.instanceMatrix.needsUpdate = true;
  };
  const diagnostics = () => { let meshCount = 0, triangles = 0; group.traverse(o => { const g = (o as THREE.Mesh).geometry; if (g) { meshCount++; triangles += (g.index ? g.index.count : g.attributes.position.count) / 3 * ((o as THREE.InstancedMesh).count ?? 1); } }); return { meshCount, triangles, headPitch: head.rotation.x, raise }; };
  const dispose = () => { group.removeFromParent(); group.traverse(o => (o as THREE.Mesh).geometry?.dispose()); body.dispose(); helmet.dispose(); };
  update({ t: 0, dt: 0, beat: 0, reduced: false });
  return { group, update, diagnostics, dispose };
}
