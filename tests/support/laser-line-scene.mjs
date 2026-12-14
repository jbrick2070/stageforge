import * as THREE from 'three';
import { IldaScanEnergyProjector } from '../../src/engine/ildaScanEnergy';
import { LASER_CONE_FRAG, LASER_SHEET_FRAG } from '../../src/engine/shaders';

const steps = 64;
const phases = [-0.48, -0.33, -0.17, 0, 0.16, 0.32, 0.49];
const gain = 0.04;
const haloGain = 0.10 + 0.28 * 0.5;

function smoothstep(x) {
  x = Math.min(1, Math.max(0, x));
  return x * x * (3 - 2 * x);
}

function profile(across) {
  const halo = 1 - smoothstep((across - 0.18) / 0.82);
  return gain * (1.45 * (1 - smoothstep(across / 0.22)) + haloGain * halo * halo);
}

function reference(x, y, dx, dy, length, halfWidth) {
  const along = x * dx + y * dy;
  const across = y * dx - x * dy;
  if (along < -0.71 || along > length + 0.71 || Math.abs(across) > halfWidth + 0.71) return 0;
  let integral = 0;
  for (let j = 0; j < steps; j++) {
    const subY = y + (j + 0.5) / steps - 0.5;
    for (let i = 0; i < steps; i++) {
      const subX = x + (i + 0.5) / steps - 0.5;
      const subAlong = subX * dx + subY * dy;
      if (subAlong >= 0 && subAlong <= length) {
        integral += profile(Math.abs(subY * dx - subX * dy) / halfWidth);
      }
    }
  }
  return integral / (steps * steps);
}

function pixelSummary(pixels, stride, box, line) {
  const { width, height, x0, y0 } = box;
  const { start, dx, dy, length, halfWidth } = line;
  const energies = [0, 0];
  const moments = [0, 0];
  const capEnergy = [0, 0];
  const capMoment = [0, 0];
  const sliceWidth = 2;
  const interior = Array.from({ length: Math.max(0, Math.floor((length - 4) / sliceWidth)) }, () => [0, 0]);
  for (let v = 0; v < height; v++) {
    for (let u = 0; u < width; u++) {
      const x = u + 0.5 - start[0];
      const y = v + 0.5 - start[1];
      const across = y * dx - x * dy;
      const along = x * dx + y * dy;
      const i = 4 * ((v + y0) * stride + u + x0);
      const values = [THREE.DataUtils.fromHalfFloat(pixels[i]), reference(x, y, dx, dy, length, halfWidth)];
      const slice = interior[Math.floor((along - 2) / sliceWidth)];
      for (let n = 0; n < values.length; n++) {
        const value = values[n];
        energies[n] += value;
        moments[n] += value * across * across;
        if (along < Math.min(2, length / 2)) {
          capEnergy[n] += value;
          capMoment[n] += value * along;
        }
        if (slice) slice[n] += value;
      }
    }
  }
  return {
    energy: energies[0], expectedEnergy: energies[1],
    widthError: Math.abs(Math.sqrt(moments[0] / energies[0]) - Math.sqrt(moments[1] / energies[1])),
    capError: Math.abs(capMoment[0] / capEnergy[0] - capMoment[1] / capEnergy[1]),
    missingSlices: interior.filter(([actual, expected]) => expected > 0.001 && actual < expected * 0.25).length,
  };
}

export function writeSegment(ribbon, index, start, end) {
  const { position, other, ribbonColor, edge } = ribbon.geometry.attributes;
  const codes = [-1, 1, -2, 1, 2, -2];
  for (let i = 0; i < codes.length; i++) {
    const n = index * 6 + i;
    const atEnd = Math.abs(codes[i]) === 2;
    position.setXYZ(n, ...(atEnd ? end : start));
    other.setXYZ(n, ...(atEnd ? start : end));
    ribbonColor.setXYZ(n, 1, 0, 0);
    edge.setX(n, codes[i]);
  }
  for (const attr of [position, other, ribbonColor, edge]) attr.needsUpdate = true;
}

function placeProjectedLine(ribbon, camera, box, config, phase) {
  const { angle, length, depth } = config;
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  const center = [box.width * 0.5 + 0.13 - phase * dy, box.height * 0.5 + 0.5 + phase * dx];
  const start = [center[0] - length * 0.5 * dx, center[1] - length * 0.5 * dy];
  const scaleX = box.width * 0.5 * camera.projectionMatrix.elements[0];
  const scaleY = box.height * 0.5 * camera.projectionMatrix.elements[5];
  const points = [start, [start[0] + dx * length, start[1] + dy * length]].map(([x, y]) => [
    (x - box.width * 0.5) * depth / scaleX + camera.position.x,
    (y - box.height * 0.5) * depth / scaleY,
    0,
  ]);
  writeSegment(ribbon, 0, ...points);
  ribbon.mesh.position.z = -depth;
  const halfWidth = 0.006 * scaleY / depth;
  return { start, dx, dy, length, halfWidth };
}

export function sampleLaserLines(capture = false) {
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  const scene = new THREE.Scene();
  const ribbon = new IldaScanEnergyProjector({ frames: [] }, 2, false);
  const material = ribbon.mesh.material;
  const fadeReference = material.clone();
  fadeReference.uniforms = { ...material.uniforms, referenceFade: { value: 1 } };
  fadeReference.vertexShader = `uniform float referenceFade;\n${material.vertexShader}`
    .replace(/vRadialFade = smoothstep\([^;]+;/, 'vRadialFade = referenceFade;');
  ribbon.mesh.visible = true;
  ribbon.geometry.setDrawRange(0, 6);
  ribbon.setAppearance(gain, 0.5);
  scene.add(ribbon.mesh);

  const stride = 216;
  const targetHeight = 82;
  const target = new THREE.WebGLRenderTarget(stride, targetHeight, { type: THREE.HalfFloatType });
  const pixels = new Uint16Array(stride * targetHeight * 4);
  const boxes = [
    { x0: 0, y0: 3, width: 100, height: 72 },
    { x0: 103, y0: 7, width: 112, height: 66 },
  ];
  const sheet = document.createElement('canvas');
  sheet.width = phases.length * boxes[0].width;
  sheet.height = 12 * boxes[0].height;
  const ctx = sheet.getContext('2d');
  const cases = [
    { name: 'subpixel', angle: 0, depth: 9, length: 59, radius: 0.12 },
    { name: 'oblique', angle: 0.64, depth: 24, length: 53, radius: 0.19 },
    { name: 'grazing', angle: 1.39, depth: 37, length: 48, radius: 0.32 },
    { name: 'transition', angle: Math.PI / 4, depth: 16, length: 42, radius: 1.15 },
    { name: 'wide', angle: 0.04, depth: 4, length: 57, radius: 2.3 },
    { name: 'short cap', angle: 0.48, depth: 16, length: 1.8, radius: 0.16 },
  ];

  function draw(camera) {
    renderer.setRenderTarget(target);
    renderer.render(scene, camera);
    renderer.readRenderTargetPixels(target, 0, 0, stride, targetHeight, pixels);
    return pixels;
  }

  function picture(box, column, row) {
    const image = ctx.createImageData(box.width, box.height);
    for (let y = 0; y < box.height; y++) {
      for (let x = 0; x < box.width; x++) {
        const input = (box.x0 + x + (box.y0 + box.height - 1 - y) * stride) * 4;
        const output = (x + y * box.width) * 4;
        const display = 255 * Math.pow(Math.min(1, THREE.DataUtils.fromHalfFloat(pixels[input]) / (gain * 1.69)), 1 / 2.2);
        image.data.set([display, display, display, 255], output);
      }
    }
    ctx.putImageData(image, column * box.width, row * box.height);
  }

  function checkGeometry(box, cam, eyeCamera) {
    const readChannel = () => Float32Array.from(draw(eyeCamera).filter((_, i) => i % 4 === 0), THREE.DataUtils.fromHalfFloat);
    const sum = values => values.reduce((total, value) => total + value, 0);
    ribbon.mesh.position.z = 0;
    ribbon.setAppearance(0.2, 0.5);
    cam.zoom = 1;
    cam.updateProjectionMatrix();
    writeSegment(ribbon, 0, [-0.9, 0, -2], [0.9, 0, -2]);
    writeSegment(ribbon, 1, [0, -0.6, -2], [0, 0.6, -2]);
    const first = readChannel();
    const split = [0.017, 0, -2];
    writeSegment(ribbon, 0, [-0.9, 0, -2], split);
    writeSegment(ribbon, 1, split, [0.9, 0, -2]);
    ribbon.geometry.setDrawRange(0, 12);
    const joined = readChannel();
    const joinError = joined.reduce((error, value, i) => Math.max(error, Math.abs(value - first[i])), 0);
    writeSegment(ribbon, 0, [-0.9, 0, -2], [0.9, 0, -2]);
    writeSegment(ribbon, 1, [0, -0.6, -2], [0, 0.6, -2]);
    ribbon.geometry.setDrawRange(6, 6);
    const second = readChannel();
    ribbon.geometry.setDrawRange(0, 12);
    const both = readChannel();
    let crossingError = 0;
    let crossingPeak = 0;
    for (let i = 0; i < both.length; i++) {
      crossingError = Math.max(crossingError, Math.abs(both[i] - first[i] - second[i]));
      if (first[i] > 0 && second[i] > 0) crossingPeak = Math.max(crossingPeak, both[i]);
    }
    ribbon.geometry.setDrawRange(0, 6);
    writeSegment(ribbon, 0, [0.22, 0.15, 0.05], [-0.94, 0.15, -3]);
    const clipped = readChannel();
    const inset = (0.05 + cam.near) / 3.05;
    writeSegment(ribbon, 0, [0.22 - 1.16 * inset, 0.15, -cam.near], [-0.94, 0.15, -3]);
    const manuallyClipped = readChannel();
    let clipDifference = 0;
    for (let i = 0; i < clipped.length; i++) clipDifference += Math.abs(clipped[i] - manuallyClipped[i]);
    writeSegment(ribbon, 0, [-0.02, 0.05, -0.15], [0.02, 0.05, 0.1]);
    const behindEnergy = sum(readChannel());
    writeSegment(ribbon, 0, [-0.9, 0, -2], [0.9, 0, -2]);
    ribbon.setAppearance(0, 0.5);
    const darkEnergy = sum(readChannel());
    let outsideEnergy = 0;
    for (let y = 0; y < targetHeight; y++) {
      for (let x = 0; x < stride; x++) {
        if (x < box.x0 || x >= box.x0 + box.width || y < box.y0 || y >= box.y0 + box.height) {
          outsideEnergy += clipped[y * stride + x];
        }
      }
    }
    ribbon.setAppearance(gain, 0.5);
    return { joinError, crossingError, crossingPeak, clipDifference, clippedEnergy: sum(clipped), behindEnergy, darkEnergy, outsideEnergy };
  }

  function checkNearFade(cam, eyeCamera, near) {
    const energy = () => draw(eyeCamera).reduce((sum, value, i) => i % 4 === 0 ? sum + THREE.DataUtils.fromHalfFloat(value) : sum, 0);
    cam.near = near;
    cam.updateProjectionMatrix();
    ribbon.mesh.position.z = 0;
    ribbon.setAppearance(0.35, 0.5);
    const eye = cam.position;
    const end = new THREE.Vector3(-0.7, 0.12, -2.7);
    const points = [0.04, 0.14, 0.28].map(x => {
      const start = new THREE.Vector3(x, 0.12, 0.05);
      writeSegment(ribbon, 0, start.toArray(), end.toArray());
      const closestAt = depth => {
        const clippedStart = start.clone().lerp(end, (depth + start.z) / (start.z - end.z));
        return new THREE.Line3(clippedStart, end).closestPointToPoint(eye, true, new THREE.Vector3()).distanceTo(eye);
      };
      const expectedDistance = closestAt(0.42);
      const baselineDistance = closestAt(cam.near);
      const current = energy();
      ribbon.mesh.material = fadeReference;
      try {
        fadeReference.uniforms.referenceFade.value = THREE.MathUtils.smoothstep(expectedDistance, 0.30, 1);
        const reference = energy();
        fadeReference.uniforms.referenceFade.value = THREE.MathUtils.smoothstep(baselineDistance, 0.30, 1);
        return { baselineDistance, expectedDistance, current, reference, oldTrimFade: energy() };
      } finally {
        ribbon.mesh.material = material;
      }
    });
    const crossing = [0.182, 0.180, 0.178].map(depth => {
      writeSegment(ribbon, 0, [0.14, 0.12, -depth], end.toArray());
      return energy();
    });
    return { near, points, crossing };
  }

  try {
    const gl = renderer.getContext();
    const resolvedSamples = [];
    scene.onAfterRender = () => {
      const count = gl.getParameter(gl.SAMPLES);
      if (!resolvedSamples.includes(count)) resolvedSamples.push(count);
    };
    const sampleCounts = Array.from(gl.getInternalformatParameter(gl.RENDERBUFFER, gl.RGBA16F, gl.SAMPLES));
    const result = [];
    const geometry = [];
    const nearFade = [];
    const stereoDifferences = [];
    for (const samples of [0, 4]) {
      if (samples && !sampleCounts.includes(samples)) throw new Error('RGBA16F 4x MSAA is required for line-energy verification');
      target.samples = samples;
      target.dispose();
      const eyes = [];
      for (const [eye, box] of boxes.entries()) {
        ribbon.setAppearance(gain, 0.5);
        const camera = new THREE.PerspectiveCamera(55, box.width / box.height, 0.6, 100);
        camera.position.x = (eye ? 1 : -1) * 0.032;
        camera.updateMatrixWorld();
        camera.viewport = new THREE.Vector4(box.x0, box.y0, box.width, box.height);
        eyes.push(camera);
        const eyeCamera = new THREE.ArrayCamera([camera]);
        for (const [index, config] of cases.entries()) {
          camera.zoom = config.radius / 0.22 / (0.006 * box.height * 0.5 / Math.tan(55 * Math.PI / 360) / config.depth);
          camera.updateProjectionMatrix();
          const frames = phases.map((phase, frame) => {
            const line = placeProjectedLine(ribbon, camera, box, config, phase);
            const summary = pixelSummary(draw(eyeCamera), stride, box, line);
            if (capture && eye === 0) picture(box, frame, index + (samples ? cases.length : 0));
            return summary;
          });
          const referenceEnergy = frames.reduce((sum, frame) => sum + frame.expectedEnergy, 0) / frames.length;
          const energies = frames.map(frame => frame.energy);
          result.push({
            samples, eye, name: config.name,
            energyError: Math.max(...frames.map(frame => Math.abs(frame.energy / frame.expectedEnergy - 1))),
            variation: (Math.max(...energies) - Math.min(...energies)) / referenceEnergy,
            widthError: Math.max(...frames.map(frame => frame.widthError)),
            capError: Math.max(...frames.map(frame => frame.capError)),
            missingSlices: frames.reduce((sum, frame) => sum + frame.missingSlices, 0),
          });
        }
        geometry.push({ samples, eye, ...checkGeometry(box, camera, eyeCamera) });
      }
      const mono = eyes.map(eye => draw(new THREE.ArrayCamera([eye])).slice());
      const stereo = draw(new THREE.ArrayCamera(eyes));
      let mismatchedChannels = 0;
      for (const [eye, box] of boxes.entries()) {
        for (let y = box.y0; y < box.y0 + box.height; y++) {
          for (let x = box.x0; x < box.x0 + box.width; x++) {
            const i = (y * stride + x) * 4;
            if (mono[eye][i] !== stereo[i]) mismatchedChannels++;
          }
        }
      }
      stereoDifferences.push({ samples, mismatchedChannels });
      for (const [eye, cam] of eyes.entries()) {
        for (const near of [0.18, 0.26]) {
          nearFade.push({ samples, eye, ...checkNearFade(cam, new THREE.ArrayCamera([cam]), near) });
        }
      }
    }
    return { sampleCounts, resolvedSamples, result, geometry, nearFade, stereoDifferences, ...(capture ? { sheet: sheet.toDataURL() } : {}) };
  } finally {
    ribbon.dispose();
    fadeReference.dispose();
    target.dispose();
    renderer.dispose();
  }
}

export function sampleDirectJoins() {
  const renderer = new THREE.WebGLRenderer({ antialias: true });
  renderer.setSize(128, 96);
  renderer.toneMapping = THREE.NeutralToneMapping;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, 128 / 96, 0.6, 100);
  const ribbon = new IldaScanEnergyProjector({ frames: [] }, 12, false);
  ribbon.mesh.visible = true;
  ribbon.setAppearance(0.8, 0.5);
  scene.add(ribbon.mesh);
  const gl = renderer.getContext();
  const pixels = new Uint8Array(128 * 96 * 4);

  function draw(count) {
    ribbon.geometry.setDrawRange(0, count * 6);
    renderer.render(scene, camera);
    gl.readPixels(0, 0, 128, 96, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
    return pixels.filter((_, i) => i % 4 === 0);
  }

  try {
    const result = [];
    for (const angle of [0, 0.64]) {
      const point = x => [x * Math.cos(angle), x * Math.sin(angle), -2];
      for (const phase of phases) {
        camera.setViewOffset(128, 96, phase, -phase * 0.33, 128, 96);
        writeSegment(ribbon, 0, point(-0.57), point(0.57));
        const single = draw(1);
        for (let i = 0; i < 12; i++) {
          writeSegment(ribbon, i, point(-0.57 + i * 0.095), point(-0.57 + (i + 1) * 0.095));
        }
        const connected = draw(12);
        const peak = single.reduce((max, value) => Math.max(max, value), 0);
        const maxDelta = connected.reduce((max, value, i) => Math.max(max, Math.abs(value - single[i])), 0);
        result.push({ angle, phase, peak, maxDelta });
      }
    }
    return result;
  } finally {
    ribbon.dispose();
    renderer.dispose();
  }
}

export function sampleProceduralRays() {
  const renderer = new THREE.WebGLRenderer();
  const scene = new THREE.Scene();
  const camera = new THREE.Camera();
  const size = 48;
  const target = new THREE.WebGLRenderTarget(size, 2, { type: THREE.HalfFloatType });
  const pixels = new Uint16Array(size * 2 * 4);
  const geometry = new THREE.PlaneGeometry(2, 2);
  const results = [];
  try {
    for (const [name, shader, duty] of [['sheet', LASER_SHEET_FRAG, 0.105], ['cone', LASER_CONE_FRAG, 0.10]]) {
      const start = shader.indexOf('float integratedRay(');
      const end = shader.indexOf('bool blanked()', start);
      const material = new THREE.ShaderMaterial({
        uniforms: { uShift: { value: 0 }, uPeriod: { value: 0 } },
        vertexShader: 'void main() { gl_Position = vec4(position, 1.0); }',
        fragmentShader: `
          uniform float uShift, uPeriod;
          ${shader.slice(start, end)}
          void main() {
            float phase = uShift + gl_FragCoord.x * uPeriod;
            gl_FragColor = vec4(rayMask(phase, ${duty}), 0.0, 0.0, 1.0);
          }
        `,
      });
      const mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      scene.add(mesh);
      for (const samples of [0, 4]) {
        target.samples = samples;
        target.dispose();
        for (const periods of [3, 12, 24, 48, 72]) {
          material.uniforms.uPeriod.value = periods / size;
          const means = phases.map(phase => {
            material.uniforms.uShift.value = phase - 8;
            renderer.setRenderTarget(target);
            renderer.render(scene, camera);
            renderer.readRenderTargetPixels(target, 0, 0, size, 2, pixels);
            return pixels.reduce((sum, value, i) => i % 4 === 0 ? sum + THREE.DataUtils.fromHalfFloat(value) : sum, 0) / (size * 2);
          });
          results.push({ name, duty, samples, periods, maxError: Math.max(...means.map(mean => Math.abs(mean - duty))) });
        }
      }
      scene.remove(mesh);
      material.dispose();
    }
    return results;
  } finally {
    geometry.dispose();
    target.dispose();
    renderer.dispose();
  }
}
