import type { AudioMetrics } from '../types/show';
import {
  createAudioModulationState,
  resetAudioModulationState,
  type AudioModulationState,
} from '../engine/audioModulation';
import { createRgbGovernorState, createScalarGovernorState } from '../engine/flashGovernor';
import {
  createGroupPhaseState,
  createHeadMotionState,
  type GroupPhaseState,
  type HeadMotionState,
} from '../engine/headMotion';
import { createPreviewFlashState, type PreviewFlashState } from '../engine/previewFlash';
import { resetTungstenFilamentState, type TungstenFilamentState } from '../engine/fixtureOpticsModel';
import { CrowdDanceTransport } from '../data/crowdDance';
import type { AtmosphereLookController } from '../engine/atmosphereLook';

/**
 * Wave E4a (`EL10` / QA H2, M1, L6): Isolated, deterministic offline render session controller.
 *
 * Lives strictly in the lazy capture closure (`0 B` in `xr-show.html` and `index.html` static closures).
 * Snapshots and resets every live simulation clock, flash governor (in-place preserving cached fixture/laser
 * map entry references), audio modulation state, tungsten filament thermal state, crowd dance transport,
 * atmospheric particle RNG/pools, phase offsets, and standby flag before rendering offline frames — and
 * faithfully restores everything on `end()` without ever re-arming DMX.
 */

export const OFFLINE_SESSION_SENTINEL = 'stageforge.offlineSession.v1';

/**
 * Runtime-validated internal contract satisfied by `StageEngine.getOfflineSessionHost()`.
 * Kept as a direct bridge so `StageEngine.ts` pays only ~35 bytes in `xr-show.html` while
 * `offlineSession.ts` validates every property upfront at session start (0 B in XR).
 */
/**
 * Wave F (`FL11`) optional spectacle hook (satisfied by the lazy `SpectacleRuntime` the engine holds in
 * `spectacle`). Snapshotted, reset and restored alongside the preview flash state; absent → no-op.
 */
export interface OfflineSpectacleSessionHook {
  snapshotSession(): unknown;
  beginOfflineSession(): void;
  restoreSession(snapshot: unknown): void;
  /** F2 (`L5`): optional offline export hooks, typed here instead of an unchecked cast at the call site. */
  ready?(): Promise<void>;
  isActive?(): boolean;
  prepareAudio?(pcm: import('./offlineAudio').OfflinePcmTrack, options?: { audioOffsetMs?: number; exportDurationMs?: number; reservedPcmBytes?: number }): Promise<void> | void;
  setTimeMapHook?(hook: ((nowMs: number) => number) | null): void;
  resolveShowTimeMs?(nowMs: number): number;
  prewarmGovernor?(rangeStartMs: number, fps: number): void;
}

export interface OfflineSessionHost {
  readonly disposed: boolean;
  readonly webXrLease: unknown;
  offlineSession: boolean;
  rafId: number | null;
  elapsed: number;
  standby: boolean;
  lastFrameTime: number;
  deferredSceneTime: number;
  lightingBeatPulse: number;
  lightClockOffsetMs: number;
  beamPhaseOffset: number;
  washPhaseOffset: number;
  motorPhaseOffset: number;
  ledPhaseOffset: number;
  pendingPreviewBeat: AudioMetrics | null;
  beamPhaseState: GroupPhaseState;
  washPhaseState: GroupPhaseState;
  laserSpeedPhaseOffsets: number[];
  laserRotPhaseOffsets: number[];
  previewFlashState: PreviewFlashState;
  audioModState: AudioModulationState;
  blinderTungsten: TungstenFilamentState;
  crowdDanceTransport?: CrowdDanceTransport;
  detailedHumans?: { beginOfflineSuspend(): void; endOfflineSuspend(): void } | null;
  avHost?: {
    beginOfflineSuspend(): unknown;
    endOfflineSuspend(wasVisible: unknown): void;
    waitForRecordedFallbacksReady?(timeoutMs?: number, signal?: AbortSignal): Promise<void>;
  } | null;
  modelCache?: { gear?: { beginOfflineSuspend(): void; endOfflineSuspend(): void } };
  atmosphereLook?: AtmosphereLookController | null;
  fog?: { color: { setRGB(r: number, g: number, b: number): unknown } } | null;
  particles?: { reset(): void } | null;
  spectacle?: OfflineSpectacleSessionHook | null;
  showFillEnvelope?: { reset(): void; value?: number } | null;
  manualFadeStart?: number;
  directedStep?: number;
  lastDemoRoomGain?: number;
  lastDemoScenicGain?: number;
  lastPoolTime?: number;
  ildaPlayTime?: number;
  cameraLerpActive?: boolean;
  orbitAuto?: boolean;
  fitCameraOnResize?: boolean;
  cameraTargetPos?: { x: number; y: number; z: number; set?(x: number, y: number, z: number): unknown };
  cameraTargetLook?: { x: number; y: number; z: number; set?(x: number, y: number, z: number): unknown };
  movingFixtures?: Array<{
    currentPan: number;
    currentTilt: number;
    directedDimmer: number;
    headMotion: HeadMotionState;
  }>;
  trussPods?: Array<{
    config: { baseY: number };
    currentY: number;
    currentTiltZ: number;
    currentTiltX: number;
    group: { position: { y: number }; rotation: { z: number; x: number } };
  }>;
  customVideoEl?: HTMLVideoElement | null;
  screenWantsPlay?: boolean;
  screenTransport?(includeSuspended?: boolean, now?: number): { playing: boolean; offsetSeconds: number };
  restoreScreenTransport?(playing: boolean, offsetSeconds?: number, now?: number): void;
  isContextLost(): boolean;
  setCaptureOutputInterlock(active: boolean): void;
  renderOfflineFrame(nowMs: number, audio: AudioMetrics, dtSec?: number): boolean;
  startLoop(): void;
}

export const OFFLINE_HOST_REQUIRED_NUMERIC_FIELDS = [
  'elapsed',
  'lastFrameTime',
  'deferredSceneTime',
  'lightingBeatPulse',
  'lightClockOffsetMs',
  'beamPhaseOffset',
  'washPhaseOffset',
  'motorPhaseOffset',
  'ledPhaseOffset',
] as const;

export const OFFLINE_HOST_REQUIRED_OBJECT_FIELDS = [
  'beamPhaseState',
  'washPhaseState',
  'laserSpeedPhaseOffsets',
  'laserRotPhaseOffsets',
  'previewFlashState',
  'audioModState',
  'blinderTungsten',
] as const;

export const OFFLINE_HOST_REQUIRED_METHODS = [
  'isContextLost',
  'setCaptureOutputInterlock',
  'renderOfflineFrame',
  'startLoop',
] as const;

export interface OfflineRenderSession {
  readonly active: boolean;
  renderFrame(nowMs: number, audio: AudioMetrics, dtSec?: number): boolean;
  end(screenOverride?: { playing: boolean; offsetSeconds?: number }): void;
}

/** Validate every bridged StageEngine property upfront so any future field rename fails fast and loudly. */
export function validateOfflineSessionHost(host: OfflineSessionHost): void {
  if (!host || typeof host !== 'object') {
    throw new Error('Offline render session host is missing.');
  }
  const rec = host as unknown as Record<string, unknown>;
  if (typeof rec.disposed !== 'boolean' || typeof rec.standby !== 'boolean' || typeof rec.offlineSession !== 'boolean') {
    throw new Error('Offline render session host is missing required boolean state fields.');
  }
  if (rec.rafId !== null && typeof rec.rafId !== 'number') {
    throw new Error('Offline render session host has invalid rafId field.');
  }
  for (const key of OFFLINE_HOST_REQUIRED_NUMERIC_FIELDS) {
    if (typeof rec[key] !== 'number') {
      throw new Error(`Offline render session host is missing numeric field "${key}".`);
    }
  }
  for (const key of OFFLINE_HOST_REQUIRED_OBJECT_FIELDS) {
    if (!rec[key] || typeof rec[key] !== 'object') {
      throw new Error(`Offline render session host is missing object field "${key}".`);
    }
  }
  for (const key of OFFLINE_HOST_REQUIRED_METHODS) {
    if (typeof rec[key] !== 'function') {
      throw new Error(`Offline render session host is missing method "${key}".`);
    }
  }
}

/**
 * Recursively copy plain objects, TypedArrays, Arrays, and Map entries from `src` into `dst`
 * IN PLACE so external object references (e.g. fixture `previewRgbGov` / `physRgbGov` pointers)
 * stay 100% valid across offline reset and live restore.
 */
function copyStateInPlace(dst: unknown, src: unknown, syncMapKeys = false): void {
  if (!dst || !src || typeof dst !== 'object' || typeof src !== 'object') return;
  if (dst instanceof Float64Array && src instanceof Float64Array) {
    dst.set(src);
    return;
  }
  if (dst instanceof Map && src instanceof Map) {
    if (syncMapKeys) {
      for (const key of dst.keys()) {
        if (!src.has(key)) dst.delete(key);
      }
    }
    for (const [key, sv] of src) {
      const dv = dst.get(key);
      if (dv !== undefined) {
        copyStateInPlace(dv, sv, syncMapKeys);
      } else if (syncMapKeys) {
        dst.set(key, structuredClone(sv));
      }
    }
    return;
  }
  if (Array.isArray(dst) && Array.isArray(src)) {
    const len = Math.min(dst.length, src.length);
    for (let i = 0; i < len; i++) {
      if (dst[i] && src[i] && typeof dst[i] === 'object') copyStateInPlace(dst[i], src[i], syncMapKeys);
      else dst[i] = src[i];
    }
    return;
  }
  const d = dst as Record<string, unknown>;
  const s = src as Record<string, unknown>;
  for (const key of Object.keys(s)) {
    const sv = s[key];
    const dv = d[key];
    if (dv && sv && typeof dv === 'object' && typeof sv === 'object') {
      copyStateInPlace(dv, sv, syncMapKeys);
    } else {
      d[key] = sv;
    }
  }
}

function resetPreviewFlashInPlace(state: PreviewFlashState): void {
  const fresh = createPreviewFlashState();
  copyStateInPlace(state, fresh);
  const freshRgb = createRgbGovernorState();
  const freshScalar = createScalarGovernorState();
  for (const gov of state.unitRgbGovernors.values()) {
    copyStateInPlace(gov, freshRgb);
  }
  for (const entry of state.laserProjectorGovernors.values()) {
    copyStateInPlace(entry.intensityGov, freshScalar);
    copyStateInPlace(entry.colorAGov, freshRgb);
    copyStateInPlace(entry.colorBGov, freshRgb);
  }
}

function resetAudioModInPlace(state: AudioModulationState): void {
  const fresh = createAudioModulationState();
  copyStateInPlace(state, fresh);
  resetAudioModulationState(state);
  const freshRgb = createRgbGovernorState();
  for (const gov of state.unitRgbGovernors.values()) {
    copyStateInPlace(gov, freshRgb);
  }
  for (const key of Object.keys(state.laserProjectorStrobes)) {
    copyStateInPlace(state.laserProjectorStrobes[key], fresh.laserStrobe);
  }
  for (const key of Object.keys(state.laserProjectorIntSlews)) {
    copyStateInPlace(state.laserProjectorIntSlews[key], fresh.laserIntSlew);
  }
}

function isHostBlocked(host: OfflineSessionHost): boolean {
  return host.disposed || Boolean(host.webXrLease) || host.isContextLost();
}

const activeHosts = new WeakSet<OfflineSessionHost>();

/**
 * Start an isolated deterministic offline render session on `host`.
 *
 * - Stops live rAF and engages `setCaptureOutputInterlock(true)` (clearing any live DMX listener,
 *   33 ms fallback control timer, and full-rate strobe opt-in so live ticks cannot interleave).
 * - Snapshots & resets elapsed time, standby, flash governors (in-place), audio modulation (in-place),
 *   tungsten filament, crowd dance transport, atmospheric particles, and fixture/laser phase offsets
 *   so repeated exports produce identical output regardless of prior live uptime.
 * - Restores all snapshotted live state on `end()` without ever re-arming DMX.
 */
export interface OfflineRenderSessionOptions {
  /** Initial show-time elapsed seconds for range/LTC exports (`R4-M10`), default `0`. */
  readonly initialElapsedSec?: number;
}

export function beginOfflineRenderSession(
  host: OfflineSessionHost,
  options?: OfflineRenderSessionOptions,
): OfflineRenderSession {
  validateOfflineSessionHost(host);
  if (isHostBlocked(host)) {
    throw new Error('Offline rendering is unavailable while VR is active or the viewport is disposed/lost.');
  }
  if (activeHosts.has(host)) {
    throw new Error('An offline render session is already active on this engine.');
  }
  let rafWasRunning = false;
  let interlockEngaged = false;
  let detailedSuspended = false;
  let avSuspended = false;
  let avOverlayWasVisible: unknown = false;
  const gear = host.modelCache?.gear;
  let gearSuspended = false;
  let ended = false;
  let lastNowMs: number | null = null;

  let savedScalars: {
    elapsed: number;
    standby: boolean;
    lastFrameTime: number;
    deferredSceneTime: number;
    lightingBeatPulse: number;
    lightClockOffsetMs: number;
    beamPhaseOffset: number;
    washPhaseOffset: number;
    motorPhaseOffset: number;
    ledPhaseOffset: number;
    pendingPreviewBeat: AudioMetrics | null;
  };
  let savedBeamPhase: GroupPhaseState;
  let savedWashPhase: GroupPhaseState;
  let savedLaserSpeed: number[];
  let savedLaserRot: number[];
  let savedPreviewFlash: PreviewFlashState;
  let savedSpectacle: unknown = null;
  let savedAudioMod: AudioModulationState;
  let savedTungsten: TungstenFilamentState;
  let savedCrowd: unknown;
  let savedAtmosphere: unknown = null;
  let savedScreen: { playing: boolean; offsetSeconds: number } | null = null;
  let savedShowFillValue: number | undefined;
  let savedFadeState: {
    manualFadeStart: number | undefined;
    directedStep: number | undefined;
    lastDemoRoomGain: number | undefined;
    lastDemoScenicGain: number | undefined;
    lastPoolTime: number | undefined;
    ildaPlayTime: number | undefined;
    cameraLerpActive: boolean | undefined;
    orbitAuto: boolean | undefined;
    fitCameraOnResize: boolean | undefined;
    cameraTargetPos: [number, number, number] | null;
    cameraTargetLook: [number, number, number] | null;
  };
  let savedFixtures: Array<{
    currentPan: number;
    currentTilt: number;
    directedDimmer: number;
    headMotion: HeadMotionState;
  }> | null;
  let savedPods: Array<{
    currentY: number;
    currentTiltZ: number;
    currentTiltX: number;
  }> | null;

  let stateSnapshotted = false;

  const restoreAllState = (): void => {
    if (!stateSnapshotted) return;
    host.elapsed = savedScalars.elapsed;
    host.standby = savedScalars.standby;
    host.lastFrameTime = savedScalars.lastFrameTime;
    host.deferredSceneTime = savedScalars.deferredSceneTime;
    host.lightingBeatPulse = savedScalars.lightingBeatPulse;
    host.lightClockOffsetMs = savedScalars.lightClockOffsetMs;
    host.beamPhaseOffset = savedScalars.beamPhaseOffset;
    host.washPhaseOffset = savedScalars.washPhaseOffset;
    host.motorPhaseOffset = savedScalars.motorPhaseOffset;
    host.ledPhaseOffset = savedScalars.ledPhaseOffset;
    host.pendingPreviewBeat = savedScalars.pendingPreviewBeat;
    copyStateInPlace(host.beamPhaseState, savedBeamPhase);
    copyStateInPlace(host.washPhaseState, savedWashPhase);
    for (let i = 0; i < host.laserSpeedPhaseOffsets.length && i < savedLaserSpeed.length; i++) {
      host.laserSpeedPhaseOffsets[i] = savedLaserSpeed[i];
    }
    for (let i = 0; i < host.laserRotPhaseOffsets.length && i < savedLaserRot.length; i++) {
      host.laserRotPhaseOffsets[i] = savedLaserRot[i];
    }
    copyStateInPlace(host.blinderTungsten, savedTungsten);
    copyStateInPlace(host.previewFlashState, savedPreviewFlash, true);
    if (savedSpectacle !== null) host.spectacle?.restoreSession(savedSpectacle);
    copyStateInPlace(host.audioModState, savedAudioMod, true);
    if (host.crowdDanceTransport && savedCrowd) {
      copyStateInPlace(host.crowdDanceTransport, savedCrowd);
    }
    if (detailedSuspended) {
      host.detailedHumans?.endOfflineSuspend();
      detailedSuspended = false;
    }
    if (host.atmosphereLook && savedAtmosphere) {
      copyStateInPlace(host.atmosphereLook, savedAtmosphere);
      host.fog?.color.setRGB(
        host.atmosphereLook.getAppliedR(),
        host.atmosphereLook.getAppliedG(),
        host.atmosphereLook.getAppliedB(),
      );
    }
    if (host.showFillEnvelope && savedShowFillValue !== undefined) {
      (host.showFillEnvelope as { value?: number }).value = savedShowFillValue;
    }
    if ('manualFadeStart' in host) host.manualFadeStart = savedFadeState.manualFadeStart;
    if ('directedStep' in host) host.directedStep = savedFadeState.directedStep;
    if ('lastDemoRoomGain' in host && savedFadeState.lastDemoRoomGain !== undefined) {
      host.lastDemoRoomGain = savedFadeState.lastDemoRoomGain;
    }
    if ('lastDemoScenicGain' in host && savedFadeState.lastDemoScenicGain !== undefined) {
      host.lastDemoScenicGain = savedFadeState.lastDemoScenicGain;
    }
    if ('lastPoolTime' in host && savedFadeState.lastPoolTime !== undefined) {
      host.lastPoolTime = savedFadeState.lastPoolTime;
    }
    if ('ildaPlayTime' in host && savedFadeState.ildaPlayTime !== undefined) {
      host.ildaPlayTime = savedFadeState.ildaPlayTime;
    }
    if (host.cameraTargetPos && savedFadeState.cameraTargetPos) {
      if (typeof host.cameraTargetPos.set === 'function') {
        host.cameraTargetPos.set(...savedFadeState.cameraTargetPos);
      } else {
        host.cameraTargetPos.x = savedFadeState.cameraTargetPos[0];
        host.cameraTargetPos.y = savedFadeState.cameraTargetPos[1];
        host.cameraTargetPos.z = savedFadeState.cameraTargetPos[2];
      }
    }
    if (host.cameraTargetLook && savedFadeState.cameraTargetLook) {
      if (typeof host.cameraTargetLook.set === 'function') {
        host.cameraTargetLook.set(...savedFadeState.cameraTargetLook);
      } else {
        host.cameraTargetLook.x = savedFadeState.cameraTargetLook[0];
        host.cameraTargetLook.y = savedFadeState.cameraTargetLook[1];
        host.cameraTargetLook.z = savedFadeState.cameraTargetLook[2];
      }
    }
    if ('cameraLerpActive' in host && savedFadeState.cameraLerpActive !== undefined) {
      host.cameraLerpActive = savedFadeState.cameraLerpActive;
    }
    if ('orbitAuto' in host && savedFadeState.orbitAuto !== undefined) {
      host.orbitAuto = savedFadeState.orbitAuto;
    }
    if ('fitCameraOnResize' in host && savedFadeState.fitCameraOnResize !== undefined) {
      host.fitCameraOnResize = savedFadeState.fitCameraOnResize;
    }
    if (host.movingFixtures && savedFixtures) {
      const count = Math.min(host.movingFixtures.length, savedFixtures.length);
      for (let i = 0; i < count; i++) {
        host.movingFixtures[i].currentPan = savedFixtures[i].currentPan;
        host.movingFixtures[i].currentTilt = savedFixtures[i].currentTilt;
        host.movingFixtures[i].directedDimmer = savedFixtures[i].directedDimmer;
        copyStateInPlace(host.movingFixtures[i].headMotion, savedFixtures[i].headMotion);
      }
    }
    if (host.trussPods && savedPods) {
      const count = Math.min(host.trussPods.length, savedPods.length);
      for (let i = 0; i < count; i++) {
        const pod = host.trussPods[i];
        pod.currentY = savedPods[i].currentY;
        pod.currentTiltZ = savedPods[i].currentTiltZ;
        pod.currentTiltX = savedPods[i].currentTiltX;
        pod.group.position.y = pod.currentY;
        pod.group.rotation.z = pod.currentTiltZ;
        pod.group.rotation.x = pod.currentTiltX;
      }
    }
    try { host.particles?.reset(); } catch { /* ignore on rollback */ }
  };

  activeHosts.add(host);
  try {
    savedScalars = {
      elapsed: host.elapsed,
      standby: host.standby,
      lastFrameTime: host.lastFrameTime,
      deferredSceneTime: host.deferredSceneTime,
      lightingBeatPulse: host.lightingBeatPulse,
      lightClockOffsetMs: host.lightClockOffsetMs,
      beamPhaseOffset: host.beamPhaseOffset,
      washPhaseOffset: host.washPhaseOffset,
      motorPhaseOffset: host.motorPhaseOffset,
      ledPhaseOffset: host.ledPhaseOffset,
      pendingPreviewBeat: host.pendingPreviewBeat,
    };
    savedBeamPhase = structuredClone(host.beamPhaseState);
    savedWashPhase = structuredClone(host.washPhaseState);
    savedLaserSpeed = [...host.laserSpeedPhaseOffsets];
    savedLaserRot = [...host.laserRotPhaseOffsets];
    savedPreviewFlash = structuredClone(host.previewFlashState);
    savedSpectacle = host.spectacle ? host.spectacle.snapshotSession() : null;
    savedAudioMod = structuredClone(host.audioModState);
    savedTungsten = structuredClone(host.blinderTungsten);
    savedCrowd = host.crowdDanceTransport ? structuredClone(host.crowdDanceTransport) : null;
    savedAtmosphere = host.atmosphereLook ? structuredClone(host.atmosphereLook) : null;
    savedScreen = host.customVideoEl && host.screenTransport ? host.screenTransport(false) : null;
    // Hidden video can be paused by wall visibility while still set to resume on reveal.
    if (savedScreen && host.screenWantsPlay !== undefined) savedScreen.playing = host.screenWantsPlay;
    savedShowFillValue = host.showFillEnvelope ? (host.showFillEnvelope as { value?: number }).value : undefined;
    savedFadeState = {
      manualFadeStart: host.manualFadeStart,
      directedStep: host.directedStep,
      lastDemoRoomGain: host.lastDemoRoomGain,
      lastDemoScenicGain: host.lastDemoScenicGain,
      lastPoolTime: host.lastPoolTime,
      ildaPlayTime: host.ildaPlayTime,
      cameraLerpActive: host.cameraLerpActive,
      orbitAuto: host.orbitAuto,
      fitCameraOnResize: host.fitCameraOnResize,
      cameraTargetPos: host.cameraTargetPos
        ? [host.cameraTargetPos.x, host.cameraTargetPos.y, host.cameraTargetPos.z]
        : null,
      cameraTargetLook: host.cameraTargetLook
        ? [host.cameraTargetLook.x, host.cameraTargetLook.y, host.cameraTargetLook.z]
        : null,
    };
    savedFixtures = host.movingFixtures
      ? host.movingFixtures.map((fx) => ({
        currentPan: fx.currentPan,
        currentTilt: fx.currentTilt,
        directedDimmer: fx.directedDimmer,
        headMotion: structuredClone(fx.headMotion),
      }))
      : null;
    savedPods = host.trussPods
      ? host.trussPods.map((pod) => ({
        currentY: pod.currentY,
        currentTiltZ: pod.currentTiltZ,
        currentTiltX: pod.currentTiltX,
      }))
      : null;
    stateSnapshotted = true;

    host.offlineSession = true;
    rafWasRunning = host.rafId !== null;
    if (rafWasRunning) {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(host.rafId!);
      host.rafId = null;
    }
    if (host.customVideoEl && !host.customVideoEl.paused) {
      host.customVideoEl.pause();
    }
    host.setCaptureOutputInterlock(true);
    interlockEngaged = true;
    if (gear) {
      gearSuspended = true;
      gear.beginOfflineSuspend();
    }

    // Reset simulation & governor state to deterministic `initialElapsedSec` (0 for full shows, range start for range exports, H2/M1/R4-M10) without firing live `previewRig()` callbacks.
    const initialElapsed = options?.initialElapsedSec !== undefined && Number.isFinite(options.initialElapsedSec) && options.initialElapsedSec > 0
      ? options.initialElapsedSec
      : 0;
    host.elapsed = initialElapsed;
    host.standby = false;
    host.deferredSceneTime = 0;
    host.lightingBeatPulse = 0;
    host.lightClockOffsetMs = 0;
    host.beamPhaseOffset = 0;
    host.washPhaseOffset = 0;
    host.motorPhaseOffset = 0;
    host.ledPhaseOffset = 0;
    host.pendingPreviewBeat = null;
    copyStateInPlace(host.beamPhaseState, createGroupPhaseState());
    copyStateInPlace(host.washPhaseState, createGroupPhaseState());
    host.laserSpeedPhaseOffsets.fill(0);
    host.laserRotPhaseOffsets.fill(0);
    resetTungstenFilamentState(host.blinderTungsten);
    resetPreviewFlashInPlace(host.previewFlashState);
    host.spectacle?.beginOfflineSession();
    resetAudioModInPlace(host.audioModState);
    if (host.crowdDanceTransport) {
      copyStateInPlace(host.crowdDanceTransport, new CrowdDanceTransport());
    }
    if (host.detailedHumans) {
      host.detailedHumans.beginOfflineSuspend();
      detailedSuspended = true;
    }
    if (host.avHost) {
      avOverlayWasVisible = host.avHost.beginOfflineSuspend();
      avSuspended = true;
    }
    if (host.atmosphereLook) {
      host.atmosphereLook.reset();
      host.fog?.color.setRGB(
        host.atmosphereLook.getAppliedR(),
        host.atmosphereLook.getAppliedG(),
        host.atmosphereLook.getAppliedB(),
      );
    }
    host.showFillEnvelope?.reset();
    if ('manualFadeStart' in host) host.manualFadeStart = undefined;
    if ('directedStep' in host) host.directedStep = undefined;
    if ('lastDemoRoomGain' in host) host.lastDemoRoomGain = 1;
    if ('lastDemoScenicGain' in host) host.lastDemoScenicGain = 1;
    if ('lastPoolTime' in host) host.lastPoolTime = initialElapsed;
    if ('ildaPlayTime' in host) host.ildaPlayTime = initialElapsed;
    if ('cameraLerpActive' in host) host.cameraLerpActive = false;
    if ('orbitAuto' in host) host.orbitAuto = false;
    if ('fitCameraOnResize' in host) host.fitCameraOnResize = false;
    if (host.movingFixtures) {
      const freshHead = createHeadMotionState(0, 0);
      for (const fx of host.movingFixtures) {
        fx.currentPan = 0;
        fx.currentTilt = 0;
        fx.directedDimmer = 0;
        copyStateInPlace(fx.headMotion, freshHead);
      }
    }
    if (host.trussPods) {
      for (const pod of host.trussPods) {
        pod.currentY = pod.config.baseY;
        pod.currentTiltZ = 0;
        pod.currentTiltX = 0;
        pod.group.position.y = pod.currentY;
        pod.group.rotation.z = 0;
        pod.group.rotation.x = 0;
      }
    }
    host.particles?.reset();
  } catch (err) {
    // M1: Roll back ALL snapshotted fields on partial startup failure so live state is never left corrupted.
    try { restoreAllState(); } catch { /* ignore secondary rollback error */ }
    if (detailedSuspended) {
      try { host.detailedHumans?.endOfflineSuspend(); } catch { /* ignore */ }
      detailedSuspended = false;
    }
    if (avSuspended) {
      try { host.avHost?.endOfflineSuspend(avOverlayWasVisible); } catch { /* ignore */ }
      avSuspended = false;
    }
    host.offlineSession = false;
    if (interlockEngaged) {
      try { host.setCaptureOutputInterlock(false); } catch { /* ignore */ }
    }
    if (savedScreen && host.restoreScreenTransport) {
      try { host.restoreScreenTransport(savedScreen.playing, savedScreen.offsetSeconds); } catch { /* ignore */ }
    }
    if (rafWasRunning && !isHostBlocked(host)) {
      try { host.startLoop(); } catch { /* ignore */ }
    }
    activeHosts.delete(host);
    if (gearSuspended) {
      try { gear?.endOfflineSuspend(); } catch { /* ignore secondary rollback error */ }
    }
    throw err;
  }

  const end: OfflineRenderSession['end'] = (screenOverride) => {
    if (ended) return;
    ended = true;
    activeHosts.delete(host);
    try {
      restoreAllState();
      host.offlineSession = false;
      const screen = screenOverride ?? savedScreen;
      if (screen && host.restoreScreenTransport) {
        host.restoreScreenTransport(screen.playing, screen.offsetSeconds);
      }
    } finally {
      if (detailedSuspended) {
        try { host.detailedHumans?.endOfflineSuspend(); } catch { /* ignore */ }
        detailedSuspended = false;
      }
      host.offlineSession = false;
      host.setCaptureOutputInterlock(false);
      try {
        gear?.endOfflineSuspend();
      } finally {
        if (rafWasRunning && !isHostBlocked(host)) host.startLoop();
      }
    }
  };

  return {
    get active() {
      return !ended;
    },
    renderFrame(nowMs: number, audio: AudioMetrics, dtSec?: number): boolean {
      if (ended) throw new Error('Cannot render frame after offline session has ended.');
      const step = dtSec !== undefined && Number.isFinite(dtSec) && dtSec >= 0
        ? dtSec
        : (lastNowMs !== null && nowMs >= lastNowMs ? (nowMs - lastNowMs) / 1000 : 1 / 60);
      lastNowMs = nowMs;
      return host.renderOfflineFrame(nowMs, audio, step);
    },
    end,
  };
}
