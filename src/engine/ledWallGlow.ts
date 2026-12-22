import * as THREE from 'three';
import { withExportRole } from './exportRole';
import { DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL } from './shaders';

const GLOW_VERT = /* glsl */ `
#include <clipping_planes_pars_vertex>
uniform vec2 uPlaneSize;
varying vec2 vPos;
void main(){vPos=position.xy*uPlaneSize;vec4 mvPosition=modelViewMatrix*vec4(position,1.0);gl_Position=projectionMatrix*mvPosition;
#include <clipping_planes_vertex>
}`;

const GLOW_FRAG = /* glsl */ `
#include <clipping_planes_pars_fragment>
uniform vec2 uHalfSize;
uniform vec3 uColor;
uniform float uLevel;
varying vec2 vPos;
void main(){
#include <clipping_planes_fragment>
vec2 d=max(abs(vPos)-uHalfSize,0.0);float dist=length(d);if(dist<=0.0)discard;
float s=0.30*uLevel*exp(-1.7*dist)*(1.0-smoothstep(0.6,1.0,dist/1.8));
if(s<=0.001)discard;float a=clamp(s,0.0,1.0);
gl_FragColor=vec4(s>1.0?uColor*s:uColor,a);
${DIRECT_OUTPUT_ADDITIVE_TAIL_GLSL}
}`;

export class LedWallGlow {
  readonly mesh: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  readonly geometry: THREE.PlaneGeometry;
  readonly material: THREE.ShaderMaterial;
  private placed = false;
  private disposed = false;

  constructor(scene: THREE.Scene) {
    const geo = new THREE.PlaneGeometry(1, 1);
    const mat = new THREE.ShaderMaterial({
      clipping: true,
      uniforms: {
        uHalfSize: { value: new THREE.Vector2() },
        uPlaneSize: { value: new THREE.Vector2() },
        uColor: { value: new THREE.Color() },
        uLevel: { value: 0 },
      },
      vertexShader: GLOW_VERT,
      fragmentShader: GLOW_FRAG,
      transparent: true,
      depthTest: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: true,
    });
    const mesh = withExportRole(new THREE.Mesh(geo, mat), 'preview');
    mesh.name = 'LED wall glow';
    mesh.userData.noBatch = true;
    mesh.renderOrder = 13;
    mesh.visible = false;
    mesh.frustumCulled = false;
    this.geometry = geo;
    this.material = mat;
    this.mesh = mesh;
    scene.add(mesh);
  }

  place(x: number, y: number, z: number, yawRad: number, width: number, height: number): void {
    if (this.disposed) return;
    if (
      !Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)
      || !Number.isFinite(yawRad) || !Number.isFinite(width) || !Number.isFinite(height)
      || width <= 0 || height <= 0
    ) {
      this.clear();
      return;
    }
    const pw = width + 3.6;
    const ph = height + 3.6;
    this.mesh.position.set(x + Math.sin(yawRad) * 0.12, y, z + Math.cos(yawRad) * 0.12);
    this.mesh.rotation.set(0, yawRad, 0);
    this.mesh.scale.set(pw, ph, 1);
    this.material.uniforms.uHalfSize.value.set(width * 0.5, height * 0.5);
    this.material.uniforms.uPlaneSize.value.set(pw, ph);
    this.placed = true;
  }

  clear(): void {
    this.placed = false;
    this.mesh.visible = false;
    this.material.uniforms.uLevel.value = 0;
  }

  update(colorA: THREE.Color, colorB: THREE.Color, level: number, blackout: boolean): void {
    if (this.disposed || !this.placed || blackout || !Number.isFinite(level) || level <= 0.001) {
      this.mesh.visible = false;
      this.material.uniforms.uLevel.value = 0;
      return;
    }
    (this.material.uniforms.uColor.value as THREE.Color).setRGB(
      (colorA.r + colorB.r) * 0.5,
      (colorA.g + colorB.g) * 0.5,
      (colorA.b + colorB.b) * 0.5,
    );
    this.material.uniforms.uLevel.value = level;
    this.mesh.visible = true;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.placed = false;
    this.mesh.visible = false;
    this.mesh.parent?.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
  }
}
