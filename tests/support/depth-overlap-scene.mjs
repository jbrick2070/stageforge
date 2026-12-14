import * as THREE from 'three';
import { CinematicPostPipeline } from '../../src/engine/cinematicPipeline';
import { volumetricBeamProxy } from '../../src/engine/beamProxy';
import { DEPTH_FX_SHARED_UNIFORMS } from '../../src/engine/depthAwareFx';
import { DEFAULT_RENDER_SETTINGS } from '../../src/engine/renderSettings';
import { IldaScanEnergyProjector } from '../../src/engine/ildaScanEnergy';
import { cloneMaterialWithHooks } from '../../src/engine/shaderHookRegistry';
import { writeSegment } from './laser-line-scene.mjs';

function summarize(pixels) {
  const energy = [0, 0, 0];
  for (let i = 0; i < pixels.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) energy[channel] += THREE.DataUtils.fromHalfFloat(pixels[i + channel]);
  }
  return energy;
}

function silhouetteFringe(raw, width, height) {
  let maxLitBoxPixelsPerRow = 0;
  let litInterior = 0;
  for (let y = 4; y < height - 4; y++) {
    const covered = x => THREE.DataUtils.fromHalfFloat(raw[(y * width + x) * 4 + 2]) > 0.99;
    let lit = 0;
    for (let x = 2; x < width - 2; x++) {
      if (!covered(x) || raw[(y * width + x) * 4] === 0) continue;
      lit++;
      if (covered(x - 2) && covered(x + 2)) litInterior++;
    }
    maxLitBoxPixelsPerRow = Math.max(maxLitBoxPixelsPerRow, lit);
  }
  return { maxLitBoxPixelsPerRow, litInterior };
}

function imageUrl(pixels, width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d');
  const image = context.createImageData(width, height);
  for (let y = 0; y < height; y++) {
    const start = (height - 1 - y) * width * 4;
    image.data.set(pixels.subarray(start, start + width * 4), y * width * 4);
  }
  context.putImageData(image, 0, 0);
  return canvas.toDataURL();
}

export async function measureDepthAndOverlap(renderer, scene, beam, batch, plane) {
  const perspective = new THREE.PerspectiveCamera(48, 4 / 3, 0.18, 100);
  perspective.position.set(0, 3, 7);
  perspective.lookAt(0, 3, 0);
  const ortho = new THREE.OrthographicCamera(-3.5, 3.5, 2.625, -2.625, 0, 100);
  ortho.position.copy(perspective.position);
  ortho.lookAt(0, 3, 0);
  batch.visible = plane.visible = false;
  beam.material.uniforms.uScrimNormalT.value.w = 0;
  scene.background = new THREE.Color(0);
  const box = new THREE.Mesh(new THREE.BoxGeometry(1.4, 4.6, 0.2), new THREE.MeshBasicMaterial({ color: 0x000000 }));
  scene.add(box);
  const ribbon = new IldaScanEnergyProjector({ frames: [] }, 1, true);
  ribbon.geometry.setDrawRange(0, 6);
  ribbon.setAppearance(0.4, 0.5, new THREE.Color(0, 1, 0));
  ribbon.mesh.visible = false;
  scene.add(ribbon.mesh);
  const pipeline = new CinematicPostPipeline(renderer, scene, perspective, 1);
  const lights = [beam];
  for (let i = 1; i < 4; i++) {
    const copy = beam.clone();
    copy.material = cloneMaterialWithHooks(beam.material);
    scene.add(copy);
    lights.push(copy);
  }

  let width;
  let height;
  let raw;
  const endPass = pipeline.passTimer.end.bind(pipeline.passTimer);
  pipeline.passTimer.end = pass => {
    endPass(pass);
    if (pass === 'fx' && raw) renderer.readRenderTargetPixels(pipeline.fxRT ?? pipeline.sceneRT, 0, 0, width, height, raw);
  };
  const flags = { depthFx: true, contactAo: false, heroShadows: false };
  const settings = (w, h, aa, bloom = 'off') => {
    width = w;
    height = h;
    renderer.setSize(w, h);
    pipeline.applySettings(w, h, 1, { ...DEFAULT_RENDER_SETTINGS, bloom, aa }, 'high', false, 0.6, flags);
  };
  const draw = () => {
    raw = new Uint16Array(width * height * 4);
    pipeline.render();
    const display = new Uint8Array(raw.length);
    const gl = renderer.getContext();
    gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, display);
    const center = (Math.floor(height / 2) * width + Math.floor(width / 2)) * 4;
    return {
      raw, display, center: Array.from(raw.subarray(center, center + 3), THREE.DataUtils.fromHalfFloat),
      displayCenter: Array.from(display.subarray(center, center + 3)), energy: summarize(raw),
    };
  };
  const warm = async () => {
    pipeline.render();
    await pipeline.beamVolume.pending;
    if (!pipeline.beamVolume.variants.get(beam)?.ready) throw new Error('The rendered depth test needs a prepared beam variant');
  };

  try {
    settings(128, 96, 'none');
    box.visible = false;
    await warm();
    const one = () => lights.forEach((light, i) => { light.visible = i === 0; });
    one();
    const frames = [];
    const images = {};
    const silhouettes = [];
    let depthReleases = 0;
    pipeline.linDepthRT.addEventListener('dispose', () => depthReleases++);
    for (const aa of ['none', 'msaa']) {
      for (const [pose, camera] of [['perspective', perspective], ['off axis', perspective], ['orthographic', ortho], ['inside', perspective]]) {
        pipeline.camera = camera;
        settings(aa === 'none' ? 128 : 129, 96, aa);
        perspective.clearViewOffset();
        perspective.position.z = pose === 'inside' ? 1.1 : 7;
        perspective.near = pose === 'inside' ? 0.55 : 0.18;
        if (pose === 'off axis') perspective.setViewOffset(128, 96, 8, 0, 128, 96);
        perspective.updateProjectionMatrix();
        const positions = pose === 'inside' ? [0.4498, -0.5, -3] : [2.4, 0.25, -3];
        const partial = {};
        for (const [name, z] of [['open', null], ...positions.map((value, i) => [['front', 'through', 'behind'][i], value])]) {
          box.visible = z !== null;
          box.position.set(pose === 'off axis' ? 0.4 : 0, 3, z ?? 0);
          const frame = draw();
          partial[name] = { center: frame.center[0], energy: frame.energy[0] };
          if (aa === 'msaa') images[`${pose}-${name}`] = imageUrl(frame.display, width, height);
        }
        frames.push({ aa, pose, ...partial });
        if (pose === 'inside') {
          box.material.color.setRGB(0, 0, 1);
          box.scale.x = 0.33;
          box.position.z = positions[0];
          const mask = draw();
          silhouettes.push({ aa, ...silhouetteFringe(mask.raw, width, height) });
          images[`silhouette-${aa}`] = imageUrl(mask.display, width, height);
          box.material.color.setRGB(0, 0, 0);
          box.scale.x = 1;
        }
      }
    }

    pipeline.camera = perspective;
    perspective.position.z = 7;
    perspective.near = 0.18;
    perspective.updateProjectionMatrix();
    box.position.set(0, 3, 0.25);
    const single = draw().center[0];
    batch.count = 1;
    batch.visible = true;
    beam.visible = false;
    batch.material.uniforms.uHaze.value = beam.material.uniforms.uHaze.value;
    batch.material.uniforms.uScrimNormalT.value.w = 0;
    for (const entry of volumetricBeamProxy.attributes) {
      const attribute = batch.geometry.attributes[entry.name];
      entry.write(beam.material, attribute.array, 0);
      attribute.needsUpdate = true;
    }
    pipeline.splitter.markDirty();
    pipeline.render();
    await pipeline.beamVolume.pending;
    const clippedInstance = draw().center[0];
    batch.visible = false;
    ribbon.mesh.visible = true;
    box.position.set(0, 3, 0.25);
    const line = {};
    for (const z of [1.1, -0.7]) {
      writeSegment(ribbon, 0, [-1.4, 3, z], [1.4, 3, z]);
      box.visible = false;
      const open = draw();
      box.visible = true;
      const occluded = draw();
      line[z] = { open: open.energy[1], occluded: occluded.energy[1], center: occluded.center[1] };
      images[`line-${z}`] = imageUrl(occluded.display, width, height);
    }

    box.visible = ribbon.mesh.visible = false;
    const states = [];
    const colors = [[1, 0.05, 0.01], [0.03, 1, 0.02], [0.01, 0.04, 1], [0.65, 0.12, 0.5]];
    const setLights = (active, mixed = false, reverse = false) => lights.forEach((light, i) => {
      light.visible = active.includes(i);
      light.renderOrder = reverse ? 3 - i : i;
      light.material.uniforms.uColor.value.setRGB(...colors[mixed ? i : 0]);
    });
    const captureOverlap = (name, active, mixed, reverse, intensity = 4) => {
      setLights(active, mixed, reverse);
      for (const light of lights) light.material.uniforms.uIntensity.value = intensity;
      const frame = draw();
      states.push({ name, center: frame.center, energy: frame.energy, displayCenter: frame.displayCenter });
      if (active.length === 4) images[name] = imageUrl(frame.display, width, height);
    };
    for (const count of [1, 2, 4]) captureOverlap(`${count} red`, [0, 1, 2, 3].slice(0, count));
    for (let i = 0; i < 4; i++) captureOverlap(`mixed source ${i}`, [i], true);
    captureOverlap('mixed', [0, 1, 2, 3], true);
    captureOverlap('mixed reversed', [0, 1, 2, 3], true, true);
    captureOverlap('saturated source', [0], false, false, 40);
    captureOverlap('saturated source doubled', [0], false, false, 80);
    settings(129, 96, 'msaa', 'half');
    captureOverlap('mixed bloom', [0, 1, 2, 3], true);
    const activeDepth = pipeline.linDepthRT.texture;
    pipeline.linDepthRT.addEventListener('dispose', () => depthReleases++);
    const distinctDepth = activeDepth !== pipeline.sceneRT.depthTexture && activeDepth !== pipeline.fxRT.depthTexture;
    const memory = pipeline.getDiagnostics();
    pipeline.dispose();
    return {
      frames, line, states, images, depthReleases, distinctDepth, silhouettes, clippedInstance, single,
      sharedDepthCleared: DEPTH_FX_SHARED_UNIFORMS.uSfLinDepth.value === null,
      memory: { width, height, samples: pipeline.samples, estimatedBytes: memory.estimatedRtBytes },
    };
  } finally {
    pipeline.dispose();
    for (const light of lights.slice(1)) light.material.dispose();
    box.geometry.dispose();
    box.material.dispose();
    ribbon.dispose();
  }
}
