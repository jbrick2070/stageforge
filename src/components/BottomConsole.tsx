import type { LiveCamera, LiveWallSource } from '../data/liveWall';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Zap,
  Sparkles,
  Sliders,
  Wind,
  Power,
  Save,
  Tv,
  ArrowDown,
  Flame,
  Upload,
  ShieldAlert,
  ChevronDown,
  ChevronUp,
  Check,
  Ruler,
  Ellipsis,
  Camera,
  RotateCcw,
} from 'lucide-react';
import {
  AudioMapConfig,
  AudioMetrics,
  BumpState,
  ColorSplitMode,
  HeadGroup,
  HeadLook,
  LaserPattern,
  LedVisualMode,
  MotorMode,
  MovementMode,
  RigConfig,
  ShowCue,
  ShowState,
} from '../types/show';
import type { LiveStore } from '../state/liveTelemetry';
import type { AudioModulationTelemetry } from '../engine/audioModulation';
import { deferredComponent } from './deferred';
import { ErrorBoundary } from './ErrorBoundary';
import { headLook } from '../data/movingGroups';
import { COLOR_PALETTES } from '../data/showSeed';
import { FOCUS_NUDGE_RANGE, focusMarks } from '../engine/focusAim';
import { LaserSafetyChip, LaserSafetyPanel } from './LaserSafetyPanel';
import { IldaLoader, type IldaControlProps } from './IldaLoader';
import { evaluateLaserSafety } from '../data/laserSafety';
import { isCustomMainWall, resolveStudioGeometry } from '../data/studioGeometryCore';
import { canMoveHoistHeight, usesMotorPatternSpeed } from '../data/trussMotors';
import { evaluateLaserScan } from '../data/laserScan';
import { getCatalogEntry } from '../data/equipmentCatalog';
import { laserProjectors } from '../data/laserProjectors';
import type { CameraTrackPanelProps } from './CameraTrackPanel';
import type { SpectacleAppHost } from '../types/spectacleTypes';
import type { TempoControlProps } from './TopBar';
import type { ClockMode } from '../showControl/clockOwner';
import type { NativeStage, ScreenRef } from '../data/showFile';
import type { SecondaryScreenEvent } from '../data/studioGeometry';
import {
  cueMarkers,
  layoutTicks,
  screenGlances,
  scrubPosition,
  timecode,
  wallMarkers,
  type ScreenGlance,
  type ScreenGlanceState,
  type TakeTick,
} from '../data/transportGlance';

// ONE lazy chunk for the Camera Track and Spectacle tabs (its default export picks the panel from its props).
const LazyConsolePanel = React.lazy(() => import('./consolePanels'));
const AudioMappingSection = deferredComponent(() => import('./AudioMappingSection').then((m) => m.AudioMappingSection));
const SecondaryScreenCues = deferredComponent(() => import('./SecondaryScreenCues').then((m) => m.SecondaryScreenCues));
const LaserProjectorControls = deferredComponent(() => import('./LaserProjectorControls').then((m) => m.LaserProjectorControls));

type ConsoleTab = 'show' | 'dmx' | 'laser' | 'motors_fx' | 'cameras' | 'spectacle';

interface BottomConsoleProps {
  phone: boolean;
  hidden: boolean;
  state: ShowState;
  bloomDisabledReason?: string;
  bump: BumpState;
  operatorBlackout: boolean;
  blackoutKey?: 'SPACE' | 'K';
  onOperatorBlackout: () => void;
  rig: RigConfig;
  cues: ShowCue[];
  activeCueId: string | null;
  cueModified: boolean;
  onPatchState: (patch: Partial<ShowState>) => void;
  onPatchLaser: (patch: Partial<ShowState['laser']>) => void;
  onPatchMotors: (patch: Partial<ShowState['motors']>) => void;
  onPatchAtmo: (patch: Partial<ShowState['atmo']>) => void;
  onPatchLed: (patch: Partial<ShowState['led']>) => void;
  onSetPodMotor: (podId: string, height: number, tilt: number) => void;
  onTriggerCue: (cue: ShowCue) => void;
  onSaveCue: (cueId: string) => void;
  onStoreNextCue?: () => void;
  onUploadScreen: (file: File) => void;
  /** The live picture on the wall, if one is up: a shared window or a camera. */
  liveVideo: LiveWallSource | null;
  liveVideoOpening: boolean;
  onLiveVideo: (source: LiveWallSource | null) => void;
  /** The cameras the browser lists by name, and the one picked for the wall. Empty until a camera has been allowed. */
  liveCameras: readonly LiveCamera[];
  liveCameraId: string | null;
  onLiveCamera: (id: string) => void;
  screenName: string;
  captureVideoPosition: boolean;
  onCaptureVideoPosition: (capture: boolean) => void;
  videoPlaying: boolean;
  onToggleVideo: () => void;
  onEditCues: () => void;
  onBack: () => void;
  onGo: () => void;
  onResetCue: () => void;
  onHold: () => void;
  follow: number | 'held' | null;
  stage?: NativeStage;
  /** The main LED as App resolves it (replayed or live screen plus engine transport). */
  mainScreen?: Pick<ScreenRef, 'kind' | 'name' | 'playing'>;
  /** Names of referenced media files that are not linked. */
  missingMedia?: readonly string[];
  onApplyWallCue: (event: SecondaryScreenEvent, file?: File) => void;
  onRemoveWallCue: (target: string, atMs: number) => void;
  take: {
    mode: 'idle' | 'recording' | 'playing';
    timeMs: number;
    durationMs: number;
    hasTake: boolean;
    canResume: boolean;
    cues: Array<{ atMs: number; cueId: string; name: string }>;
    /** Exact take position in ms (timeMs only refreshes every few frames while playing). */
    playhead?: () => number;
    record: () => void;
    cancel?: () => void;
    trim?: (startMs: number, endMs: number) => void;
    play: () => void;
    resume: () => void;
    pause: () => void;
    seek: (ms: number) => void;
    stop: () => void;
  };
  clockMode: ClockMode;
  tempo: TempoControlProps;
  audioStore: LiveStore<AudioMetrics>;
  audioModStore: LiveStore<AudioModulationTelemetry>;
  onToggleAudioReactive: () => void;
  onChangeAudioMap: (next?: AudioMapConfig) => void;
  onUploadAudio: (file: File) => void;
  onToggleMic: () => void;
  ilda: Omit<IldaControlProps, 'allBeamOnly'>;
  onSetBump: (key: keyof BumpState, active: boolean) => void;
  measureEnabled?: boolean;
  onToggleMeasure?: () => void;
  cameraTrack?: CameraTrackPanelProps;
  /** Wave F lazy Spectacle builder host (edit-capable desks only). */
  spectacle?: SpectacleAppHost;
}

const MOVEMENT_MODES: { id: MovementMode; label: string }[] = [
  { id: 'sweep', label: 'Sweep' },
  { id: 'fan', label: 'Fan' },
  { id: 'circle', label: 'Circle' },
  { id: 'figure8', label: 'Fig-8' },
  { id: 'wave', label: 'Wave' },
  { id: 'flyout', label: 'Flyout' },
  { id: 'ballyhoo', label: 'Ballyhoo' },
  { id: 'crowd_scan', label: 'Crowd' },
  { id: 'manual', label: 'Position' },
];

// Free position ranges as rendered by StageEngine (radians at full fader travel).
const FREE_PAN_DEG = Math.round((1.45 * 180) / Math.PI);
const FREE_TILT_DEG = Math.round((1.15 * 180) / Math.PI);

const LASER_PATTERNS: { id: LaserPattern; label: string; desc: string }[] = [
  { id: 'liquid_sky', label: 'Liquid Sky', desc: 'Rolling wave canopy' },
  { id: 'tunnel', label: 'Laser Tunnel', desc: 'Hollow spinning cone' },
  { id: 'fan', label: 'Beam Fan', desc: 'Razor multi-ray fan' },
  { id: 'wave', label: 'Sine Wave', desc: 'Oscillating ribbon' },
  { id: 'matrix', label: 'Matrix Cage', desc: 'Cross-beam grid' },
  { id: 'starburst', label: 'Starburst', desc: 'Prism ray flashes' },
  { id: 'horizon', label: 'Horizon Scan', desc: 'Wide scanner plane' },
  { id: 'dual_cones', label: 'Dual Vortex', desc: 'Counter-spin cones' },
];

const MOTOR_MODES: { id: MotorMode; label: string }[] = [
  { id: 'high', label: 'High Roof' },
  { id: 'low', label: 'Low Intimate' },
  { id: 'v_tilt', label: 'V-Chevron' },
  { id: 'wave', label: 'Kinetic Wave' },
  { id: 'breathe', label: 'Breathe' },
  { id: 'drop', label: 'THE DROP' },
  { id: 'manual', label: 'Manual Hoists' },
];

const LED_MODES: { id: LedVisualMode; label: string }[] = [
  { id: 'tunnel', label: 'Tunnel' },
  { id: 'cybergrid', label: 'Cyber Grid' },
  { id: 'spectrum', label: 'Spectrum' },
  { id: 'plasma', label: 'Plasma' },
  { id: 'strobe_bars', label: 'Chevrons' },
  { id: 'mandala', label: 'Mandala' },
  { id: 'tour_text', label: 'Tour Text' },
  { id: 'custom', label: 'Custom Media' },
];

// The scrubber markers reach every cue; the chip row stays one line.
const CUE_CHIP_LIMIT = 48;

const GLANCE_LABEL: Record<ScreenGlanceState, string> = { play: 'Play', hold: 'Hold', missing: 'Missing', none: 'Empty' };
const GLANCE_STYLE: Record<ScreenGlanceState, string> = {
  play: 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200',
  hold: 'bg-amber-500/20 border-amber-400/40 text-amber-200',
  missing: 'bg-rose-500/25 border-rose-400/60 text-rose-200',
  none: 'bg-white/5 border-white/10 text-zinc-400',
};

/** Clip and state in effect on every screen at the playhead. */
function ScreenBadges({ glances }: { glances: ScreenGlance[] }) {
  return (
    <ul aria-label="Screen status" className="mb-1.5 grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-1">
      {glances.map(g => {
        const text = `${g.label}: ${g.name || 'no clip'}, ${GLANCE_LABEL[g.state]}`;
        return (
          <li
            key={g.id}
            data-screen={g.id}
            data-state={g.state}
            aria-label={text}
            title={text}
            className="flex items-center gap-1 min-w-0 rounded border border-white/10 bg-black/40 px-1.5 py-0.5 font-mono-tech text-[9px] leading-tight"
          >
            <span className="shrink-0 max-w-[45%] truncate text-zinc-400">{g.label}</span>
            <span className={`min-w-0 flex-1 truncate ${g.state === 'none' ? 'text-zinc-500' : 'text-zinc-100'}`}>{g.name || '—'}</span>
            <span className={`shrink-0 rounded border px-1 uppercase tracking-wider ${GLANCE_STYLE[g.state]}`}>{GLANCE_LABEL[g.state]}</span>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Cue (cyan bar, top lane) and secondary-wall (fuchsia diamond, bottom lane) markers
 * under the take scrubber. The rail sits below the range input so it never blocks a
 * drag; each marker seeks on click and the rail is one tab stop with arrow-key roving.
 */
function TakeMarkers({ ticks, onSeek, phone }: { ticks: TakeTick[]; onSeek: (ms: number) => void; phone: boolean }) {
  const rail = useRef<HTMLDivElement>(null);
  const [focusIndex, setFocusIndex] = useState(0);
  const active = Math.min(focusIndex, Math.max(0, ticks.length - 1));
  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const last = ticks.length - 1;
    const steps: Record<string, number> = {
      ArrowRight: active + 1, ArrowDown: active + 1, ArrowLeft: active - 1, ArrowUp: active - 1, Home: 0, End: last,
    };
    if (!Object.hasOwn(steps, event.key) || last < 0) return;
    event.preventDefault();
    const index = Math.max(0, Math.min(last, steps[event.key]));
    setFocusIndex(index);
    rail.current?.querySelectorAll<HTMLButtonElement>('button')[index]?.focus();
  };
  if (phone && !ticks.length) return null;
  return (
    <div
      ref={rail}
      role={ticks.length ? 'toolbar' : undefined}
      aria-label={ticks.length ? 'Take markers' : undefined}
      aria-orientation={ticks.length ? 'horizontal' : undefined}
      onKeyDown={onKeyDown}
      className={phone ? 'take-markers-phone' : 'relative h-3.5 mt-1'}
    >
      {!phone && <span aria-hidden="true" className="absolute left-[5px] right-[5px] top-1/2 h-px bg-white/10" />}
      {ticks.map((tick, i) => {
        const merged = tick.count > 1;
        const mark = tick.kind === 'cue'
          ? `h-full rounded-full ${merged ? 'w-[3px] bg-cyan-100 shadow-[0_0_4px_rgba(103,232,249,0.9)]' : 'w-0.5 bg-cyan-300'}`
          : `${merged ? 'w-[6px] h-[6px] bg-fuchsia-200 shadow-[0_0_4px_rgba(232,121,249,0.9)]' : 'w-[5px] h-[5px] bg-fuchsia-400'} rotate-45 rounded-[1px]`;
        return (
          <button
            key={tick.key}
            type="button"
            tabIndex={i === active ? 0 : -1}
            aria-label={tick.label}
            title={tick.label}
            data-kind={tick.kind}
            data-at-ms={tick.atMs}
            onFocus={() => setFocusIndex(i)}
            onClick={() => onSeek(tick.atMs)}
            className={phone ? 'take-marker-chip' : `group absolute ${tick.kind === 'cue' ? 'top-0 items-start' : 'bottom-0 items-center'} h-[7px] w-2.5 -translate-x-1/2 flex justify-center cursor-pointer before:absolute before:content-[''] before:inset-y-0 before:-inset-x-[5px]`}
            style={phone ? undefined : { left: `calc(5px + (100% - 10px) * ${tick.position})` }}
          >
            <span aria-hidden="true" className={`block ${mark} group-hover:bg-white group-focus-visible:bg-white`} />
            {phone && <span aria-hidden="true">{timecode(tick.atMs)}</span>}
          </button>
        );
      })}
    </div>
  );
}

function FollowCountdown({ deadline }: { deadline: number }) {
  const [now, setNow] = useState(() => performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(performance.now()), 100);
    return () => window.clearInterval(timer);
  }, []);
  return <span className="cue-countdown">Follow in {(Math.max(0, deadline - now) / 1000).toFixed(1)} s</span>;
}

export const BottomConsole: React.FC<BottomConsoleProps> = ({
  phone, hidden,
  state,
  bloomDisabledReason,
  bump,
  operatorBlackout,
  blackoutKey = 'SPACE',
  onOperatorBlackout,
  rig,
  cues,
  activeCueId,
  cueModified,
  onPatchState,
  onPatchLaser,
  onPatchMotors,
  onPatchAtmo,
  onPatchLed,
  onSetPodMotor,
  onTriggerCue,
  onSaveCue,
  onStoreNextCue,
  captureVideoPosition, onCaptureVideoPosition,
  onUploadScreen, liveVideo, liveVideoOpening, onLiveVideo, liveCameras, liveCameraId, onLiveCamera, screenName, videoPlaying, onToggleVideo, onEditCues, onBack, onGo, onResetCue, onHold, follow,
  stage, mainScreen, missingMedia, onApplyWallCue, onRemoveWallCue, take,
  clockMode, tempo, audioStore, audioModStore, onToggleAudioReactive, onChangeAudioMap, onUploadAudio, onToggleMic, ilda,
  onSetBump, measureEnabled = false, onToggleMeasure, cameraTrack, spectacle,
}) => {
  const [tab, setTab] = useState<ConsoleTab>('show');
  // Coalesce scrubber drags to one seek per frame; each seek re-resolves the whole desk.
  const seekFrame = useRef(0);
  const seekTarget = useRef(0);
  const latestTake = useRef(take);
  latestTake.current = take;
  const scrub = (ms: number) => {
    seekTarget.current = ms;
    if (seekFrame.current) return;
    seekFrame.current = requestAnimationFrame(() => {
      seekFrame.current = 0;
      latestTake.current.seek(seekTarget.current);
    });
  };
  useEffect(() => () => cancelAnimationFrame(seekFrame.current), []);
  // Range rounded up to the step (App clamps), value kept on the step grid; see scrubPosition.
  const { max: scrubMax, value: scrubValue } = scrubPosition(take.timeMs, take.durationMs);
  const seekNow = (ms: number) => {
    cancelAnimationFrame(seekFrame.current);
    seekFrame.current = 0;
    take.seek(ms);
  };
  const ticks = useMemo(
    () => layoutTicks([...cueMarkers(take.cues), ...wallMarkers(stage)], take.durationMs, { rangeMs: scrubMax }),
    [take.cues, stage, take.durationMs, scrubMax],
  );
  // Resolve the screens on the same clock as the walls: clamped to the take unless recording.
  const glanceMs = take.mode === 'recording' ? take.timeMs : Math.min(take.timeMs, take.durationMs);
  const wallsRunning = take.mode === 'recording' || (take.mode === 'playing' && take.timeMs < take.durationMs);
  const glances = screenGlances(stage, glanceMs, wallsRunning, mainScreen, missingMedia ?? []);
  const marks = useMemo(() => focusMarks(rig), [rig]);
  const resolvedRig = useMemo(() => resolveStudioGeometry(rig, stage?.layout).rig, [rig, stage?.layout]);
  const laserSafety = useMemo(
    () => evaluateLaserSafety(resolvedRig, state.laser, { ildaClip: ilda.clip, bumpLaser: bump.laser, stage }),
    [resolvedRig, state.laser, ilda.clip, bump.laser, stage],
  );
  const { allLasersBeamOnly, ildaFlickerWarning } = useMemo(() => {
    const units = laserProjectors(resolvedRig);
    const specs = units.map((u) => getCatalogEntry(u.catalogId)?.laser);
    const allBeamOnly = units.length > 0 && specs.every((sp) => sp?.capability === 'beam');
    let flickerWarning: string | null = null;
    if (ilda.clip && units.length > 0) {
      const peakPts = ilda.clip.frames.reduce((mx, f) => Math.max(mx, f.count), 1);
      const slowestKpps = specs.reduce((mn, sp) => Math.min(mn, sp?.scanSpeedKpps ?? 30), Infinity);
      flickerWarning = evaluateLaserScan(Number.isFinite(slowestKpps) ? slowestKpps : 30, peakPts).warning;
    }
    return { allLasersBeamOnly: allBeamOnly, ildaFlickerWarning: flickerWarning };
  }, [resolvedRig, ilda.clip]);
  const [headTarget, setHeadTarget] = useState<'all' | HeadGroup>('all');
  const head = headTarget === 'all' ? state : headLook(state, headTarget);
  const focusMark = marks.find(m => m.id === head.focusMarkId);
  const patchHead = (patch: Partial<HeadLook>) => {
    if (headTarget === 'all') onPatchState(patch);
    else onPatchState({ movingGroups: { ...state.movingGroups,
      [headTarget]: { ...state.movingGroups?.[headTarget], ...patch } } });
  };
  const clearHead = () => {
    if (headTarget === 'all') return;
    const remaining = { ...state.movingGroups };
    delete remaining[headTarget];
    onPatchState({ movingGroups: remaining });
  };
  const [collapsed, setCollapsed] = useState(() => window.matchMedia('(max-height: 500px)').matches);
  const [storeMode, setStoreMode] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const moreButton = useRef<HTMLButtonElement>(null);
  const tabs = useRef<HTMLDivElement>(null);
  const deskBody = useRef<HTMLDivElement>(null);
  const selectTab = (next: ConsoleTab) => {
    if (phone && next !== tab) {
      deskBody.current?.scrollTo(0, 0);
      setMoreOpen(false);
    }
    setTab(next);
    setCollapsed(false);
  };
  useEffect(() => {
    const row = tabs.current;
    if (!phone || hidden || !row) return;
    const updateOverflow = () => {
      row.dataset.moreLeft = String(row.scrollLeft > 1);
      row.dataset.moreRight = String(row.scrollWidth - row.clientWidth - row.scrollLeft > 1);
    };
    const followActive = () => {
      row.querySelector('.desk-tab[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      updateOverflow();
    };
    const observer = new ResizeObserver(followActive);
    observer.observe(row);
    row.addEventListener('scroll', updateOverflow);
    followActive();
    return () => {
      observer.disconnect();
      row.removeEventListener('scroll', updateOverflow);
    };
  }, [phone, hidden, tab]);

  const closeMore = () => {
    setMoreOpen(false);
    moreButton.current?.focus();
  };
  const motorizedPods = resolvedRig.trussPods.filter(canMoveHoistHeight);
  const hasMotorizedPods = motorizedPods.length > 0;
  const hasLaser = laserSafety.projectorCount > 0;
  const hasWall = rig.ledWall.enabled || isCustomMainWall(stage?.walls.find(wall => wall.id === 'main-led'));
  const hasFloor = (type: string) => resolvedRig.floorFx.some(group => group.type === type && group.count > 0);
  const noWall = hasWall ? undefined : 'This stage has no main wall.';
  const noLaser = hasLaser ? undefined : 'This stage has no laser projectors.';
  const noSmoke = hasFloor('smoke') ? undefined : 'This stage has no smoke jets.';
  const noCo2 = hasFloor('co2') ? undefined : 'This stage has no CO₂ jets.';
  const tempoReason = tempo.trackLocked ? 'Tempo is locked to the demo track map.' : undefined;
  const { mode: motorMode } = state.motors;
  const patternSpeedDisabledReason = !hasMotorizedPods
    ? 'This stage has no motorized trusses.'
    : bump.motorDrop ? 'Pattern speed is paused during Rig Drop.'
      : usesMotorPatternSpeed(motorMode) ? undefined
        : 'Pattern speed only applies to V-Chevron, Kinetic Wave, and Breathe.';
  const motorSetupHint = stage?.layout?.replace ? 'Turn off Replace rig layout in Stage Designer.'
    : rig.trussPods.some(pod => !pod.motorized) ? 'In Rig Builder, click STATIC on a truss.'
      : rig.trussPods.length ? 'In Rig Builder, toggle a truss motor off and on.'
        : 'Add a truss in Rig Builder.';
  const mediaInputRef = useRef<HTMLInputElement>(null);

  const handleMediaUpload = onUploadScreen;
  const currentIndex = cues.findIndex(cue => cue.id === activeCueId);
  const nextIndex = currentIndex + 1 < cues.length ? currentIndex + 1 : 0;
  const cueLabel = (index: number) => cues[index] ? `${String(index + 1).padStart(2, '0')} ${cues[index].name}` : '—';

  const cueOptions = (
    <>
      <button onClick={onResetCue} disabled={!cues.length || take.mode === 'playing' || clockMode === 'chase'}>Reset to cue 1</button>
      <button onClick={onEditCues} disabled={take.mode !== 'idle'}>Edit cue list</button>
      <button
        disabled={take.mode === 'playing' || clockMode === 'chase'}
        onClick={() => setStoreMode((s) => !s)}
        className={`px-2 py-0.5 rounded text-[10px] font-mono-tech flex items-center gap-1 border cursor-pointer transition ${
          storeMode
            ? 'bg-rose-500/30 border-rose-400 text-rose-200 animate-pulse'
            : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
        }`}
        title="Click then choose a pad to store your current lighting, laser & motor look"
      >
        <Save className="w-3 h-3" />
        {storeMode ? 'Choose a cue pad' : 'Store cue'}
      </button>
    </>
  );
  const [trimOpen, setTrimOpen] = useState(false);
  const [trimInSec, setTrimInSec] = useState('0');
  const [trimOutSec, setTrimOutSec] = useState('0');
  useEffect(() => {
    if (take.mode !== 'idle' || !take.hasTake || take.durationMs < 250) {
      setTrimOpen(false);
    }
  }, [take.mode, take.hasTake, take.durationMs]);
  const openTrim = () => {
    setTrimInSec('0');
    setTrimOutSec((take.durationMs / 1000).toFixed(2));
    setTrimOpen(true);
  };
  const takeButtons = take.mode === 'idle' ? (
    <>
      <button onClick={take.record}>{take.hasTake ? 'Record new take' : 'Record take'}</button>
      <button onClick={take.play} disabled={!take.hasTake || clockMode !== 'master'} title={!take.hasTake ? 'Record a take first' : clockMode !== 'master' ? 'Replay requires the desk clock' : undefined}>Replay take</button>
      {take.canResume && clockMode === 'master' && <button onClick={take.resume}>Resume take</button>}
      {take.trim && take.hasTake && take.durationMs >= 250 && clockMode === 'master' && (
        <button type="button" aria-expanded={trimOpen} onClick={() => (trimOpen ? setTrimOpen(false) : openTrim())}>
          {trimOpen ? 'Close trim' : 'Trim take'}
        </button>
      )}
    </>
  ) : (
    <>
      {take.mode === 'playing' && <button onClick={take.pause}>Pause replay</button>}
      <button onClick={take.stop}>{take.mode === 'recording' ? 'Stop recording' : 'Stop replay'}</button>
      {take.mode === 'recording' && take.cancel && <button type="button" onClick={take.cancel}>Cancel recording</button>}
    </>
  );
  const measureButton = onToggleMeasure && (
    <button
      type="button"
      data-testid="console-measure-toggle"
      aria-pressed={measureEnabled}
      onClick={onToggleMeasure}
      title="Toggle live measurements & safety zones (key M)"
      className={`desk-measure inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-mono-tech border cursor-pointer transition ${
        measureEnabled
          ? 'bg-cyan-500/20 border-cyan-400/70 text-cyan-200'
          : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
      }`}
    >
      <Ruler className="w-3 h-3" aria-hidden="true" />
      <span>Measure</span>
    </button>
  );

  return (
    <section aria-label="Lighting desk" className="stage-dock" hidden={hidden}>
      {/* Console Tab Header + Persistent Quick Status */}
      <div className="desk-tabs">
        <div className="desk-tabs-scroll" ref={tabs}>
          <TabBtn active={tab === 'show'} onClick={() => selectTab('show')} icon={<Sparkles className="w-3.5 h-3.5" />} label="Show cues" shortLabel="Cues" phone={phone} accent="cyan" />
          <TabBtn active={tab === 'dmx'} onClick={() => selectTab('dmx')} icon={<Sliders className="w-3.5 h-3.5" />} label="Lighting" shortLabel="Lights" phone={phone} accent="purple" />
          <TabBtn active={tab === 'laser'} onClick={() => selectTab('laser')} icon={<Zap className="w-3.5 h-3.5" />} label="Lasers" shortLabel="Lasers" phone={phone} accent="emerald" />
          <TabBtn active={tab === 'motors_fx'} onClick={() => selectTab('motors_fx')} icon={<Wind className="w-3.5 h-3.5" />} label="Motors & FX" shortLabel="Motors" phone={phone} accent="amber" />
          {cameraTrack && (
            <TabBtn
              testId="console-tab-cameras"
              active={tab === 'cameras'}
              onClick={() => selectTab('cameras')}
              icon={<Camera className="w-3.5 h-3.5" />}
              label={cameraTrack.shots.length > 0 ? `Cameras (${cameraTrack.shots.length})` : 'Cameras'}
              shortLabel="Cam"
              phone={phone}
              accent="sky"
            />
          )}
          {spectacle && <TabBtn active={tab === 'spectacle'} onClick={() => selectTab('spectacle')} icon={<Flame size={14} />} label="Spectacle" shortLabel="FX" phone={phone} accent="amber" />}
          {phone && measureButton}
        </div>

        <div className="flex items-center gap-2">
          {cameraTrack?.director.pausedByOrbit && (
            <button
              type="button"
              data-testid="console-resume-director"
              onClick={cameraTrack.onResumeDirector}
              title="Resume Director View after manual camera orbit"
              className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] font-mono-tech border border-amber-400/70 bg-amber-500/20 hover:bg-amber-500/35 text-amber-100 cursor-pointer transition"
            >
              <RotateCcw className="w-3 h-3" aria-hidden="true" />
              <span>Resume Director</span>
            </button>
          )}
          {!phone && measureButton}
          <button
            onClick={() => setCollapsed((v) => !v)}
            className="desk-collapse p-1 rounded bg-white/5 hover:bg-white/10 text-zinc-300 cursor-pointer"
            aria-expanded={!collapsed}
            aria-label={collapsed ? 'Expand console' : 'Minimize console'}
            title={collapsed ? 'Expand Console' : 'Minimize Console'}
          >
            {collapsed ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Main Console Deck Body */}
      {!collapsed && (
        <div ref={deskBody} className={`desk-body ${tab === 'motors_fx' ? 'desk-body--motors' : ''} grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_234px] gap-3`}>
          {/* LEFT WORKSPACE: Active Tab */}
          <div className="min-w-0">
            {tab === 'show' && (
              <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-4">
                {/* 8 Cue Executor Pads */}
                <div>
                  <div className="cue-stack" role="group" aria-label="Cue stack">
                    <div className="cue-stack-position" role="status">
                      <span><small>Now</small> <strong>{cueLabel(currentIndex)}</strong>
                        {currentIndex >= 0 && cueModified && <em>Modified</em>}</span>
                      <span><small>Next</small> <strong>{cueLabel(nextIndex)}</strong>
                        {currentIndex >= 0 && nextIndex === 0 && <em>Wrap</em>}</span>
                    </div>
                    {typeof follow === 'number' && <div className="cue-actions cue-follow">
                      <FollowCountdown key={follow} deadline={follow}/>
                      <button onClick={onHold}>Hold follow</button>
                    </div>}
                    {follow === 'held' && <span className="cue-countdown">Follow held · manual GO</span>}
                  </div>
                  <div className="cue-actions cue-transport">
                    <button disabled={!cues.length || take.mode === 'playing' || clockMode === 'chase'} onClick={onBack}>Back</button>
                    <button className="cue-go" data-editor-blackout-space title={blackoutKey === 'K' ? 'Enter to GO. K toggles operator blackout.' : 'Enter to GO. Space toggles operator blackout.'} disabled={!cues.length || take.mode === 'playing' || clockMode === 'chase'} onClick={onGo}>GO</button>
                    {phone ? (
                      <button ref={moreButton} className="cue-more" type="button" aria-label="More"
                        aria-expanded={moreOpen} aria-controls="phone-cue-options"
                        onClick={() => setMoreOpen(open => !open)}
                        onKeyDown={event => {
                          if (event.key === 'Escape' && moreOpen) closeMore();
                        }}>
                        <Ellipsis aria-hidden="true" size={18} />
                      </button>
                    ) : cueOptions}
                  </div>
                  {phone && (
                    <div id="phone-cue-options" role="group" aria-label="Cue and take actions"
                      className="cue-actions cue-options" hidden={!moreOpen}
                      onClick={event => { if ((event.target as HTMLElement).closest('button:enabled')) closeMore(); }}
                      onKeyDown={event => {
                        if (event.key !== 'Escape') return;
                        event.stopPropagation();
                        closeMore();
                      }}>
                      {cueOptions}
                      {takeButtons}
                    </div>
                  )}
                  {phone && storeMode && <p className="cue-store-prompt" role="status">Choose a cue pad</p>}
                  <div className="cue-actions take-actions">
                    {!phone && takeButtons}
                    {(take.mode !== 'idle' || take.hasTake) && (
                      <output>
                        {timecode(take.timeMs)}
                        {take.hasTake && take.mode !== 'recording' ? ` / ${timecode(take.durationMs)}` : ''}
                      </output>
                    )}
                  </div>
                  {take.hasTake && take.mode !== 'recording' && take.durationMs > 0 && (
                    <div className="mb-1.5 space-y-1">
                      <div>
                        <input
                          type="range"
                          aria-label="Take position"
                          min={0}
                          max={scrubMax}
                          step={50}
                          value={scrubValue}
                          aria-valuetext={`${timecode(Math.min(take.timeMs, take.durationMs))} of ${timecode(take.durationMs)}`}
                          onChange={e => scrub(e.currentTarget.valueAsNumber)}
                          className="console-slider w-full"
                        />
                        <TakeMarkers ticks={ticks} onSeek={seekNow} phone={phone} />
                      </div>
                      {trimOpen && take.trim && take.mode === 'idle' && (
                        <div
                          role="group"
                          aria-label="Trim take range"
                          className="flex flex-wrap items-center gap-1.5 px-2 py-1.5 rounded bg-white/5 border border-white/10 text-[11px] font-mono-tech"
                        >
                          <label className="inline-flex items-center gap-1">
                            <span>In (s)</span>
                            <input
                              type="number"
                              aria-label="Trim start (s)"
                              min={0}
                              max={Number((take.durationMs / 1000).toFixed(2))}
                              step={0.1}
                              value={trimInSec}
                              onChange={e => setTrimInSec(e.currentTarget.value)}
                              className="w-16 px-1 py-0.5 rounded bg-black/50 border border-white/15 text-zinc-100"
                            />
                          </label>
                          <button
                            type="button"
                            className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/15 text-zinc-200 cursor-pointer"
                            onClick={() => setTrimInSec(((take.playhead?.() ?? take.timeMs) / 1000).toFixed(2))}
                          >
                            Set In
                          </button>
                          <label className="inline-flex items-center gap-1">
                            <span>Out (s)</span>
                            <input
                              type="number"
                              aria-label="Trim end (s)"
                              min={0.25}
                              max={Number((take.durationMs / 1000).toFixed(2))}
                              step={0.1}
                              value={trimOutSec}
                              onChange={e => setTrimOutSec(e.currentTarget.value)}
                              className="w-16 px-1 py-0.5 rounded bg-black/50 border border-white/15 text-zinc-100"
                            />
                          </label>
                          <button
                            type="button"
                            className="px-1.5 py-0.5 rounded bg-white/10 hover:bg-white/15 text-zinc-200 cursor-pointer"
                            onClick={() => setTrimOutSec(((take.playhead?.() ?? take.timeMs) / 1000).toFixed(2))}
                          >
                            Set Out
                          </button>
                          <button
                            type="button"
                            className="px-2 py-0.5 rounded bg-cyan-500/25 border border-cyan-400/60 text-cyan-100 hover:bg-cyan-500/35 cursor-pointer"
                            onClick={() => {
                              const startMs = Math.round(Number(trimInSec) * 1000);
                              const endMs = Math.round(Number(trimOutSec) * 1000);
                              take.trim?.(startMs, endMs);
                              setTrimOpen(false);
                            }}
                          >
                            Apply trim
                          </button>
                        </div>
                      )}
                      {take.cues.length > 0 && (
                        <div className="flex gap-1 overflow-x-auto whitespace-nowrap [scrollbar-width:thin]">
                          {take.cues.slice(0, CUE_CHIP_LIMIT).map((entry, i) => (
                            <button
                              key={`${entry.atMs}-${entry.cueId}-${i}`}
                              type="button"
                              onClick={() => seekNow(entry.atMs)}
                              className="shrink-0 px-1.5 py-0.5 rounded bg-white/5 hover:bg-cyan-500/20 border border-white/10 text-[9px] font-mono-tech text-zinc-200 cursor-pointer"
                            >
                              {timecode(entry.atMs)} {entry.name}
                            </button>
                          ))}
                          {take.cues.length > CUE_CHIP_LIMIT && (
                            <span
                              className="shrink-0 self-center px-1 text-[9px] font-mono-tech text-zinc-500"
                              title="Later cues are on the scrubber markers"
                            >
                              +{take.cues.length - CUE_CHIP_LIMIT}
                            </span>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {(take.mode !== 'idle' || take.hasTake) && <ScreenBadges glances={glances} />}
                  {storeMode && onStoreNextCue && (
                    <div className="mb-1.5 flex items-center gap-2">
                      <button
                        type="button"
                        data-testid="store-next-cue-btn"
                        disabled={take.mode === 'playing' || clockMode === 'chase'}
                        onClick={() => {
                          onStoreNextCue();
                          setStoreMode(false);
                        }}
                        className="px-2.5 py-1 rounded bg-cyan-500/25 hover:bg-cyan-500/35 border border-cyan-400/60 text-[11px] font-mono-tech text-cyan-100 cursor-pointer"
                      >
                        + Store as next cue ({cues.length + 1})
                      </button>
                      <span className="text-[10px] font-mono-tech text-zinc-400">or click a cue below to overwrite</span>
                    </div>
                  )}
                  <ol className="cue-list" aria-label="Numbered cue list">
                    {cues.map((cue, idx) => {
                      const isActive = activeCueId === cue.id;
                      return (
                        <li key={cue.id}>
                        <button
                          disabled={take.mode === 'playing' || clockMode === 'chase'}
                          onClick={() => {
                            if (storeMode) {
                              onSaveCue(cue.id);
                              setStoreMode(false);
                            } else {
                              onTriggerCue(cue);
                            }
                          }}
                          className="cue-list-row"
                          aria-pressed={isActive}
                          aria-label={`Cue ${idx + 1}, ${cue.name}, fade ${cue.fadeSeconds ?? 0} seconds, ${cue.followSeconds ? `follow ${cue.followSeconds} seconds` : 'manual follow'}`}
                          style={{
                            '--cue-a': cue.state.primaryColor || cue.accent,
                            '--cue-b': cue.state.accentColor || cue.accent,
                          } as React.CSSProperties}
                        >
                          <span className="cue-number">{idx + 1}</span>
                          <strong>{cue.name}</strong>
                          <span className="cue-timing"><span>Fade {cue.fadeSeconds ?? 0}s</span><span aria-label={cue.followSeconds ? `Follow after ${cue.followSeconds} seconds` : 'Manual GO'}>{cue.followSeconds ? `Follow ${cue.followSeconds}s` : 'Manual'}</span></span>
                          <span className="cue-tag">{isActive ? <Check aria-hidden="true" /> : cue.tag}</span>
                        </button>
                        </li>
                      );
                    })}
                  </ol>
                </div>

                {/* Color Palettes + Quick Master Sliders */}
                <div className="flex flex-col justify-between gap-2 md:border-l border-white/10 md:pl-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-mono-tech text-[10px] tracking-widest text-zinc-400">
                        Fixture palette
                      </span>
                      <div className="flex items-center gap-1">
                        {(['solid', 'alternate', 'gradient', 'rainbow'] as ColorSplitMode[]).map((m) => (
                          <button
                            key={m}
                            aria-label={m + ' color split'}
                            title={m}
                            aria-pressed={state.colorSplitMode === m}
                            onClick={() => onPatchState({ colorSplitMode: m })}
                            className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tech uppercase cursor-pointer ${
                              state.colorSplitMode === m
                                ? 'bg-cyan-500/30 text-cyan-200 border border-cyan-400/50'
                                : 'bg-white/5 text-zinc-400 hover:text-white'
                            }`}
                          >
                            {{ solid: 'Solid', alternate: 'Alt', gradient: 'Grad', rainbow: 'RGB' }[m]}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="palette-bank">
                      {COLOR_PALETTES.map((pal) => (
                        <button
                          key={pal.name}
                          onClick={() =>
                            onPatchState({ primaryColor: pal.primary, accentColor: pal.accent })
                          }
                          className="palette-key"
                          style={{
                            '--cue-a': pal.primary,
                            '--cue-b': pal.accent,
                          } as React.CSSProperties}
                          title={pal.name}
                          aria-label={pal.name}
                          aria-pressed={state.primaryColor === pal.primary && state.accentColor === pal.accent}
                        >
                          <span className="palette-colors" aria-hidden="true" />
                          <span>{pal.name}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Quick Master Mix Row */}
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                    <InlineSlider label="MASTER" value={state.masterDimmer} onChange={(v) => onPatchState({ masterDimmer: v })} color="#00f0ff" />
                    <InlineSlider label="HAZE" value={state.atmo.hazeLevel} onChange={(v) => onPatchAtmo({ hazeLevel: v })} color="#94a3b8" />
                    <InlineSlider label="LASER" disabledReason={noLaser} value={state.laser.intensity} onChange={(v) => onPatchLaser({ intensity: v, enabled: v > 0.01 })} color="#00ff88" />
                    <InlineSlider label="BLOOM" disabledReason={bloomDisabledReason} value={state.bloomStrength / 1.2} display={`${Math.round((state.bloomStrength / 1.2) * 100)}%`} onChange={(v) => onPatchState({ bloomStrength: v * 1.2 })} color="#e879f9" />
                  </div>

                  {/* Tempo & Beat Grid Strip */}
                  <div className="flex flex-wrap items-center gap-1 pt-1 border-t border-white/10 font-mono-tech text-[9px]" role="group" aria-label="Desk tempo controls">
                    <span className="text-zinc-400 mr-0.5 tabular-nums" data-testid="desk-bpm-readout">{state.bpm} BPM</span>
                    <button
                      type="button"
                      data-testid="desk-tap-tempo"
                      disabled={tempo.trackLocked}
                      onClick={tempo.onTapTempo}
                      title={tempoReason ?? 'Tap tempo (key T)'}
                      className="px-1.5 py-0.5 rounded bg-cyan-500/20 border border-cyan-400/40 text-cyan-200 hover:bg-cyan-500/30 cursor-pointer"
                    >Tap</button>
                    <button
                      type="button"
                      data-testid="desk-half-time"
                      aria-label="Desk half time"
                      aria-disabled={tempo.trackLocked || !tempo.canHalfTime}
                      disabled={tempo.trackLocked || !tempo.canHalfTime}
                      title={tempoReason ?? (tempo.canHalfTime ? 'Half time (½×)' : 'Half time would fall below 70 BPM')}
                      onClick={() => { if (tempo.canHalfTime) tempo.onHalfTime(); }}
                      className={`px-1.5 py-0.5 rounded border cursor-pointer ${tempo.canHalfTime ? 'bg-white/5 border-white/15 text-zinc-200 hover:bg-white/10' : 'bg-white/5 border-white/5 text-zinc-600 cursor-not-allowed'}`}
                    >½×</button>
                    <button
                      type="button"
                      data-testid="desk-double-time"
                      aria-label="Desk double time"
                      aria-disabled={tempo.trackLocked || !tempo.canDoubleTime}
                      disabled={tempo.trackLocked || !tempo.canDoubleTime}
                      title={tempoReason ?? (tempo.canDoubleTime ? 'Double time (2×)' : 'Double time would exceed 180 BPM')}
                      onClick={() => { if (tempo.canDoubleTime) tempo.onDoubleTime(); }}
                      className={`px-1.5 py-0.5 rounded border cursor-pointer ${tempo.canDoubleTime ? 'bg-white/5 border-white/15 text-zinc-200 hover:bg-white/10' : 'bg-white/5 border-white/5 text-zinc-600 cursor-not-allowed'}`}
                    >2×</button>
                    <button
                      type="button"
                      data-testid="desk-live-bpm"
                      disabled={tempo.trackLocked || (!tempo.hasAudio && !tempo.followLiveBpm)}
                      aria-pressed={tempo.followLiveBpm}
                      onClick={tempo.onToggleFollowLiveBpm}
                      title={tempoReason ?? (!tempo.hasAudio ? 'Start an audio source first' : tempo.liveBpmStatus.state === 'unavailable' ? tempo.liveBpmStatus.reason : 'Follow live audio tempo')}
                      className={`px-1.5 py-0.5 rounded border cursor-pointer ${
                        tempo.followLiveBpm
                          ? 'bg-emerald-500/25 border-emerald-400/50 text-emerald-200'
                          : 'bg-white/5 border-white/10 text-zinc-400 hover:text-white'
                      }`}
                    >
                      Live BPM{tempo.liveBpmStatus.state === 'locked' ? ` ${tempo.liveBpmStatus.candidateBpm.toFixed(0)}` : ''}
                    </button>
                    {tempoReason && <span className="text-zinc-400">{tempoReason}</span>}
                    {tempo.beatGridStatus.state === 'analyzing' && (
                      <span className="text-cyan-300 ml-auto">Grid analysing…</span>
                    )}
                    {tempo.beatGridStatus.state === 'too_long' && (
                      <span className="text-amber-300 ml-auto" title={tempo.beatGridStatus.reason}>Grid: too long</span>
                    )}
                    {tempo.beatGridStatus.state === 'ready' && (
                      <span className="ml-auto flex items-center gap-0.5" data-testid="desk-grid-controls">
                        <span className="text-cyan-300 mr-0.5">Grid {tempo.beatGridStatus.grid.bpm.toFixed(1)}</span>
                        <button type="button" onClick={() => tempo.onNudgeGrid(-50)} className="px-1 rounded bg-white/10 hover:bg-white/20 text-zinc-200 cursor-pointer" disabled={tempo.trackLocked} title="Nudge downbeat -50 ms">−50</button>
                        <button type="button" onClick={() => tempo.onNudgeGrid(-10)} className="px-1 rounded bg-white/10 hover:bg-white/20 text-zinc-200 cursor-pointer" disabled={tempo.trackLocked} title="Nudge downbeat -10 ms">−10</button>
                        <button type="button" onClick={() => tempo.onNudgeGrid(10)} className="px-1 rounded bg-white/10 hover:bg-white/20 text-zinc-200 cursor-pointer" disabled={tempo.trackLocked} title="Nudge downbeat +10 ms">+10</button>
                        <button type="button" onClick={() => tempo.onNudgeGrid(50)} className="px-1 rounded bg-white/10 hover:bg-white/20 text-zinc-200 cursor-pointer" disabled={tempo.trackLocked} title="Nudge downbeat +50 ms">+50</button>
                        <button type="button" onClick={tempo.onSetDownbeat} className="px-1 rounded bg-cyan-500/25 border border-cyan-400/40 text-cyan-200 cursor-pointer" disabled={tempo.trackLocked} title="Set downbeat at current track position">1!</button>
                      </span>
                    )}
                  </div>
                </div>

                {/* Audio-Reactive Mappings Section (Show tab) */}
                <div className="md:col-span-2">
                  <ErrorBoundary
                    label="Audio-Reactive Mappings"
                    fallback={
                      <div className="rounded border border-white/10 bg-black/30 px-2.5 py-2 text-[11px] text-zinc-400" data-testid="audio-mappings-fallback">
                        Audio-Reactive Mappings failed to load. Reload to retry.
                      </div>
                    }
                  >
                    <AudioMappingSection
                      rig={rig}
                      audioReactive={state.audioReactive}
                      audioMap={state.audioMap}
                      audioStore={audioStore}
                      audioModStore={audioModStore}
                      onToggleAudioReactive={onToggleAudioReactive}
                      onChangeAudioMap={onChangeAudioMap}
                      onUploadAudio={onUploadAudio}
                      onToggleMic={onToggleMic}
                    />
                  </ErrorBoundary>
                </div>
              </div>
            )}

            {tab === 'dmx' && (
              <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)] gap-4">
                <div className="head-targets md:col-span-2" role="group" aria-label="Moving head target">
                  <span>Target</span>
                  {(['all', 'beam', 'wash'] as const).map((target, index) => (
                    <button key={target} aria-pressed={headTarget === target} onClick={() => setHeadTarget(target)}>
                      {['All heads', 'Beams', 'Washes'][index]}
                    </button>
                  ))}
                  {headTarget !== 'all' && state.movingGroups?.[headTarget] &&
                    <button onClick={clearHead}>Use shared look</button>}
                </div>
                {/* Vertical grandMA-style DMX Channel Fader Bank */}
                <div className="flex items-center justify-around bg-black/40 border border-white/10 rounded-lg px-2 py-2 gap-1">
                  <VerticalDmxFader label="MAST" value={state.masterDimmer} onChange={(v) => onPatchState({ masterDimmer: v })} />
                  <VerticalDmxFader label="BEAM" value={state.beamIntensity} onChange={(v) => onPatchState({ beamIntensity: v })} />
                  <VerticalDmxFader label="WASH" value={state.washIntensity} onChange={(v) => onPatchState({ washIntensity: v })} />
                  <VerticalDmxFader label="ZOOM" value={state.beamZoom} onChange={(v) => onPatchState({ beamZoom: v })} />
                  <VerticalDmxFader label="SPEED" value={head.movementSpeed} onChange={(v) => patchHead({ movementSpeed: v })} />
                  <VerticalDmxFader label="SPREAD" value={head.movementSpread} onChange={(v) => patchHead({ movementSpread: v })} />
                  <VerticalDmxFader label="STROBE" value={state.strobeRate} onChange={(v) => onPatchState({ strobeRate: v })} />
                  <VerticalDmxFader label="BLIND" value={state.blinderLevel} onChange={(v) => onPatchState({ blinderLevel: v })} />
                </div>

                {/* Movement Choreography + Custom Colors + Prism */}
                <div className="flex flex-col justify-between gap-2">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <span className="font-mono-tech text-[10px] tracking-widest text-zinc-400">
                        MOVING HEAD CHOREOGRAPHY
                      </span>
                      <button
                        onClick={() => onPatchState({ goboPrism: !state.goboPrism })}
                        className={`px-2 py-0.5 rounded text-[10px] font-mono-tech border cursor-pointer ${
                          state.goboPrism
                            ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
                            : 'bg-white/5 border-white/10 text-zinc-400'
                        }`}
                      >
                        8-FACET PRISM {state.goboPrism ? 'ON' : 'OFF'}
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      {MOVEMENT_MODES.map((m) => (
                        <button
                          key={m.id}
                          onClick={() => patchHead({ movementMode: m.id })}
                          className={`py-1 px-1.5 rounded text-[10px] font-mono-tech border cursor-pointer transition ${
                            head.movementMode === m.id
                              ? 'bg-purple-500/30 border-purple-400 text-purple-100'
                              : 'bg-black/40 border-white/10 text-zinc-400 hover:text-white'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Manual Pan/Tilt OR Custom Dual Color Pickers */}
                  {head.movementMode === 'manual' && (
                    <div className="flex flex-col gap-1.5 bg-black/40 p-2 rounded-lg border border-white/10">
                      <div role="group" aria-label="Focus point" className="flex items-center gap-1 overflow-x-auto whitespace-nowrap [scrollbar-width:none]">
                        <span className="shrink-0 font-mono-tech text-[9px] tracking-widest text-zinc-500 mr-0.5">FOCUS</span>
                        {[{ id: null, name: 'Free' }, ...marks].map((m) => {
                          const active = (focusMark?.id ?? null) === m.id;
                          return (
                            <button
                              key={m.id ?? 'free'}
                              aria-pressed={active}
                              title={m.id ? `Focus selected heads on ${m.name}` : 'Use raw pan/tilt for the selected heads'}
                              onClick={() => patchHead({ focusMarkId: m.id, manualPan: 0, manualTilt: m.id ? 0 : 0.2 })}
                              className={`shrink-0 px-1.5 py-0.5 rounded text-[10px] font-mono-tech border cursor-pointer truncate max-w-[7.5rem] ${
                                active
                                  ? 'bg-purple-500/30 border-purple-400 text-purple-100'
                                  : 'bg-black/40 border-white/10 text-zinc-400 hover:text-white'
                              }`}
                            >
                              {m.name}
                            </button>
                          );
                        })}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <InlineSlider
                          label={focusMark ? 'OFFSET X' : 'PAN'}
                          value={(head.manualPan + 1) / 2}
                          display={focusMark
                            ? `${(head.manualPan * FOCUS_NUDGE_RANGE).toFixed(1)} m`
                            : `${Math.round(head.manualPan * FREE_PAN_DEG)}°`}
                          onChange={(v) => patchHead({ manualPan: v * 2 - 1 })}
                          color="#a855f7"
                        />
                        <InlineSlider
                          label={focusMark ? 'OFFSET Z' : 'TILT'}
                          value={(head.manualTilt + 1) / 2}
                          display={focusMark
                            ? `${(head.manualTilt * FOCUS_NUDGE_RANGE).toFixed(1)} m`
                            : `${Math.round(head.manualTilt * FREE_TILT_DEG)}°`}
                          onChange={(v) => patchHead({ manualTilt: v * 2 - 1 })}
                          color="#a855f7"
                        />
                      </div>
                    </div>
                  )}
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-black/40 px-2.5 py-1.5 rounded-lg border border-white/10">
                      <label className="flex items-center gap-2 text-[11px] font-mono-tech text-zinc-300 cursor-pointer">
                        PRIMARY
                        <input
                          type="color"
                          value={head.primaryColor}
                          onChange={(e) => patchHead({ primaryColor: e.target.value })}
                          className="w-7 h-5 bg-transparent border-0 cursor-pointer"
                        />
                      </label>
                      <label className="flex items-center gap-2 text-[11px] font-mono-tech text-zinc-300 cursor-pointer">
                        ACCENT
                        <input
                          type="color"
                          value={head.accentColor}
                          onChange={(e) => patchHead({ accentColor: e.target.value })}
                          className="w-7 h-5 bg-transparent border-0 cursor-pointer"
                        />
                      </label>
                      <label className="head-color-mode">Color mix
                        <select aria-label="Head color mix" value={head.colorSplitMode}
                          onChange={e => patchHead({ colorSplitMode: e.target.value as ColorSplitMode })}>
                          <option value="solid">Solid</option><option value="alternate">Alternate</option>
                          <option value="gradient">Gradient</option><option value="rainbow">Rainbow</option>
                        </select>
                      </label>
                    </div>
                </div>
              </div>
            )}

            {tab === 'laser' && (
              <fieldset disabled={!hasLaser} className="grid min-w-0 grid-cols-1 md:grid-cols-[1.25fr_1fr] gap-3">
                {noLaser && <legend className="text-xs text-zinc-400">{noLaser}</legend>}
                {/* IEC 60825 / ANSI Z136 Safety Guidance Panel — visible above the fold on phone & desktop */}
                <div className="md:col-span-2">
                  <LaserSafetyPanel summary={laserSafety} flickerWarning={ildaFlickerWarning} />
                </div>

                {/* Laser Visuals Pattern Matrix (QuickShow / Beyond style!) & ILDA Frame Loader */}
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono-tech text-[10px] tracking-widest text-emerald-400">
                        LASER VISUALS ENGINE
                      </span>
                      <LaserSafetyChip summary={laserSafety} />
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        onClick={() => onPatchLaser({ audienceScan: !state.laser.audienceScan })}
                        className={`min-h-[44px] sm:min-h-0 px-2 py-0.5 rounded text-[10px] font-mono-tech flex items-center gap-1 border cursor-pointer ${
                          state.laser.audienceScan
                            ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                            : 'bg-white/5 border-white/10 text-zinc-400'
                        }`}
                        title="Allow lasers to dip low into the arena crowd vs overhead canopy"
                      >
                        <ShieldAlert className="w-3 h-3" />
                        CROWD SCAN {state.laser.audienceScan ? 'ON' : 'OFF'}
                      </button>
                      <button
                        onClick={() => onPatchLaser({ enabled: !state.laser.enabled })}
                        className={`min-h-[44px] sm:min-h-0 px-2.5 py-0.5 rounded text-[10px] font-mono-tech font-bold border cursor-pointer ${
                          state.laser.enabled
                            ? 'bg-emerald-500/30 border-emerald-400 text-emerald-200 shadow-[0_0_10px_rgba(16,185,129,0.35)]'
                            : 'bg-rose-500/20 border-rose-500/40 text-rose-300'
                        }`}
                      >
                        {state.laser.enabled ? 'LASER ARMED' : 'LASER OFF'}
                      </button>
                    </div>
                  </div>
                  {hasLaser && !state.laser.enabled &&
                    <p className="text-xs text-zinc-400">Arm the laser preview or raise POWER to see settings changes.</p>}
                  <IldaLoader {...ilda} allBeamOnly={allLasersBeamOnly} />
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {LASER_PATTERNS.map((p) => (
                      <button
                        key={p.id}
                        onClick={() => {
                          if (ilda.clip) ilda.onClear();
                          onPatchLaser({ pattern: p.id, enabled: true });
                        }}
                        className={`min-h-[44px] sm:min-h-0 p-1.5 rounded-lg border text-left transition cursor-pointer ${
                          state.laser.pattern === p.id && state.laser.enabled && !ilda.clip
                            ? 'bg-emerald-500/25 border-emerald-400 text-white shadow-[0_0_12px_rgba(16,185,129,0.28)]'
                            : 'bg-black/45 border-white/10 text-zinc-300 hover:border-white/25'
                        }`}
                      >
                        <div className="text-[11px] font-semibold leading-tight">{p.label}</div>
                        <div className="text-[9px] text-zinc-400 truncate mt-0.5">{p.desc}</div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Laser Scanner Encoders & Color Engine */}
                <div className="flex flex-col justify-between gap-2 md:border-l border-white/10 md:pl-3">
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
                    <InlineSlider label="POWER" value={state.laser.intensity} onChange={(v) => onPatchLaser({ intensity: v, enabled: v > 0.01 })} color="#10b981" />
                    <InlineSlider label="X-SPREAD" value={state.laser.spreadX} onChange={(v) => onPatchLaser({ spreadX: v })} color="#00f0ff" />
                    <InlineSlider label="Y-WAVE" value={state.laser.spreadY} onChange={(v) => onPatchLaser({ spreadY: v })} color="#00f0ff" />
                    <InlineSlider label="SCAN SPD" value={state.laser.speed} onChange={(v) => onPatchLaser({ speed: v })} color="#a855f7" />
                    <InlineSlider label="ROTATE" value={state.laser.rotation} onChange={(v) => onPatchLaser({ rotation: v })} color="#a855f7" />
                    <InlineSlider
                      label="PITCH"
                      value={(state.laser.tilt + 1) / 2}
                      display={`${Math.round(state.laser.tilt * 45)}°`}
                      onChange={(v) => onPatchLaser({ tilt: v * 2 - 1 })}
                      color="#f59e0b"
                    />
                    <InlineSlider label="BLANKING" value={state.laser.strobe} onChange={(v) => onPatchLaser({ strobe: v })} color="#f43f5e" />
                  </div>
                  <ErrorBoundary
                    label="Laser projector controls"
                    fallback={
                      <div className="rounded border border-white/10 bg-black/30 px-2.5 py-2 text-[11px] text-zinc-400" data-testid="laser-projector-fallback">
                        Laser projector controls failed to load. Reload to retry.
                      </div>
                    }
                  >
                    <LaserProjectorControls rig={rig} laser={state.laser} onPatch={onPatchLaser}/>
                  </ErrorBoundary>
                </div>
              </fieldset>
            )}

            {tab === 'motors_fx' && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {/* Kinetic Chain Hoist Motors */}
                <div role="group" aria-label="Kinetic chain motors" className="min-w-0 bg-black/40 border border-white/10 rounded-lg p-2">
                  <div className="font-mono-tech text-[10px] tracking-widest text-amber-400 mb-1.5">
                    KINETIC CHAIN MOTORS
                  </div>
                  <div className="grid grid-cols-2 gap-1 mb-1">
                    {MOTOR_MODES.map((m) => (
                      <button
                        key={m.id}
                        disabled={!hasMotorizedPods}
                        aria-pressed={hasMotorizedPods && motorMode === m.id}
                        onClick={() => onPatchMotors({ mode: m.id })}
                        className={`motor-pattern py-0.5 px-1.5 rounded text-[10px] font-mono-tech border cursor-pointer disabled:cursor-default disabled:opacity-50 ${
                          hasMotorizedPods && motorMode === m.id
                            ? 'bg-amber-500/30 border-amber-400 text-amber-100'
                            : 'bg-white/5 border-white/10 text-zinc-400 hover:text-white'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                  </div>
                  <InlineSlider
                    label="Pattern speed"
                    value={state.motors.speed}
                    onChange={(v) => onPatchMotors({ speed: v })}
                    color="#f59e0b"
                    disabledReason={patternSpeedDisabledReason}
                  />
                  {!hasMotorizedPods && (
                    <p className="mt-1 text-[10px] leading-tight text-zinc-400">
                      This stage has no motorized trusses.<br />{motorSetupHint}
                    </p>
                  )}
                  {hasMotorizedPods && motorMode === 'manual' && (
                    <div role="group" aria-label="Manual hoist heights" className="mt-1 grid grid-cols-1 gap-x-3 gap-y-1 md:grid-cols-2">
                      {motorizedPods.map((pod) => {
                        const target = state.motors.podTargets[pod.id] || { height: (pod.baseY - pod.motorMinY) / (pod.motorMaxY - pod.motorMinY), tilt: 0 };
                        return (
                          <InlineSlider
                            key={pod.id}
                            label={pod.name}
                            value={target.height}
                            onChange={(v) => onSetPodMotor(pod.id, v, target.tilt)}
                            color="#f59e0b"
                            disabledReason={bump.motorDrop ? 'Manual heights are paused during Rig Drop.' : undefined}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Smoke, Haze & CO2 Atmospherics */}
                <div className="bg-black/40 border border-white/10 rounded-lg p-2 flex flex-col justify-between">
                  <div>
                    <div className="font-mono-tech text-[10px] tracking-widest text-sky-400 mb-1.5">
                      SMOKE, HAZE & CO2 CRYO
                    </div>
                    <div className="space-y-2">
                      <InlineSlider label="ARENA HAZE" value={state.atmo.hazeLevel} onChange={(v) => onPatchAtmo({ hazeLevel: v })} color="#38bdf8" />
                      <InlineSlider label="SMOKE JETS" disabledReason={noSmoke} value={state.atmo.smokeOutput} onChange={(v) => onPatchAtmo({ smokeOutput: v })} color="#94a3b8" />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 mt-2">
                    <button
                      disabled={!!noCo2} title={noCo2}
                      onClick={() => onPatchAtmo({ co2Active: !state.atmo.co2Active })}
                      className={`py-1.5 rounded text-[10px] font-mono-tech font-bold border cursor-pointer ${
                        state.atmo.co2Active
                          ? 'bg-sky-500/35 border-sky-300 text-white shadow-[0_0_12px_rgba(56,189,248,0.4)]'
                          : 'bg-white/5 border-white/10 text-zinc-300 hover:bg-white/10'
                      }`}
                    >
                      CO2 LATCH {state.atmo.co2Active ? 'ON' : 'OFF'}
                    </button>
                    <button
                      disabled={!!noCo2} title={noCo2 ?? 'Fires when beat sync detects a drop'}
                      onClick={() => onPatchAtmo({ co2AutoOnDrop: !state.atmo.co2AutoOnDrop })}
                      className={`py-1.5 rounded text-[10px] font-mono-tech border cursor-pointer ${
                        state.atmo.co2AutoOnDrop
                          ? 'bg-cyan-500/25 border-cyan-400 text-cyan-200'
                          : 'bg-white/5 border-white/10 text-zinc-400'
                      }`}
                    >
                      DROP CO2 {state.atmo.co2AutoOnDrop ? 'AUTO' : 'OFF'}
                    </button>
                  </div>
                </div>

                {/* Giant LED Video Wall Controller */}
                <div className="bg-black/40 border border-white/10 rounded-lg p-2 flex flex-col justify-between">
                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <span className="font-mono-tech text-[10px] tracking-widest text-fuchsia-400 flex items-center gap-1">
                        <Tv className="w-3 h-3" /> LED VIDEO WALL
                      </span>
                      <button
                        disabled={!hasWall} title={noWall}
                        onClick={() => onPatchLed({ enabled: !state.led.enabled })}
                        className={`px-1.5 py-0.5 rounded text-[9px] font-mono-tech border cursor-pointer ${
                          state.led.enabled
                            ? 'bg-fuchsia-500/30 border-fuchsia-400 text-fuchsia-100'
                            : 'bg-white/5 border-white/10 text-zinc-400'
                        }`}
                      >
                        {state.led.enabled ? 'ON' : 'OFF'}
                      </button>
                    </div>
                    <div className="grid grid-cols-4 gap-1 mb-1.5">
                      {LED_MODES.map((m) => (
                        <button
                          key={m.id}
                          disabled={!hasWall || (m.id === 'custom' && !state.led.customMediaType)}
                          title={noWall ?? (m.id === 'custom' && !state.led.customMediaType ? 'Load screen media first' : undefined)}
                          onClick={() => onPatchLed({ visualMode: m.id, enabled: true })}
                          className={`py-1 px-1 rounded text-[9px] font-mono-tech border truncate cursor-pointer ${
                            state.led.visualMode === m.id
                              ? 'bg-fuchsia-500/30 border-fuchsia-400 text-white'
                              : 'bg-white/5 border-white/10 text-zinc-400 hover:text-white'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    {noWall && <p className="text-xs text-zinc-400">{noWall}</p>}
                    {state.led.visualMode === 'tour_text' && (
                      <input
                        type="text"
                        value={state.led.tourText}
                        onChange={(e) => onPatchLed({ tourText: e.target.value })}
                        placeholder="ARTIST // TOUR NAME"
                        className="w-full px-2 py-1 rounded bg-black/70 border border-white/15 text-[11px] font-mono-tech text-white focus:border-fuchsia-400 outline-none"
                      />
                    )}
                    <div className="flex items-center gap-2">
                      <div className="flex-1">
                        <InlineSlider label="BRIGHT" disabledReason={noWall} value={state.led.brightness} onChange={(v) => onPatchLed({ brightness: v, enabled: v > 0 })} color="#e879f9" />
                      </div>
                      {screenName && <span className="max-w-28 truncate text-xs" title={screenName}>{screenName}</span>}
                      {state.led.customMediaType === 'video' && !liveVideo && <button className="transport-btn" onClick={onToggleVideo}>
                        {videoPlaying ? 'Pause video' : 'Play video'}
                      </button>}
                      <input
                        aria-label="Load screen media"
                        ref={mediaInputRef}
                        type="file"
                        accept="image/*,video/*"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          if (f) handleMediaUpload(f);
                          e.target.value = '';
                        }}
                      />
                      <button
                        disabled={!hasWall}
                        onClick={() => mediaInputRef.current?.click()}
                        className="px-2 py-1 rounded bg-fuchsia-500/20 hover:bg-fuchsia-500/30 border border-fuchsia-400/50 text-[10px] font-mono-tech text-fuchsia-200 flex items-center gap-1 shrink-0 cursor-pointer"
                        title={noWall ?? "Upload custom video or image onto the concert LED wall"}
                      >
                        <Upload className="w-3 h-3" /> MEDIA
                      </button>
                    </div>
                    {/* The live picture has a row of its own: its buttons and the camera list wrap in a narrow panel. */}
                    <div className="live-wall-row">
                      {(liveVideo || liveVideoOpening) && <button className="transport-btn" aria-pressed={!!liveVideo} onClick={() => onLiveVideo(null)}
                        title="Take the live picture off the LED wall and stop capturing">Stop live video</button>}
                      {!liveVideo && <>
                          <button className="transport-btn" disabled={!hasWall || liveVideoOpening} onClick={() => onLiveVideo('window')}
                            title={noWall ?? "Show a window or screen on the LED wall, for example a VJ app's output. Only the picture is used and nothing is recorded."}>Live window</button>
                          <button className="transport-btn" disabled={!hasWall || liveVideoOpening} onClick={() => onLiveVideo('camera')}
                            title={noWall ?? "Show a camera or virtual camera on the LED wall"}>Live camera</button>
                        </>}
                      {liveCameras.length > 1 && liveVideo !== 'window' && <select className="live-camera-select"
                        aria-label="Camera for the LED wall"
                        title="The camera that goes on the LED wall: a webcam, a capture card, or a virtual camera such as the one OBS provides"
                        value={liveCameras.some(camera => camera.id === liveCameraId) ? liveCameraId ?? '' : ''}
                        disabled={liveVideoOpening}
                        onChange={e => onLiveCamera(e.target.value)}>
                        <option value="" disabled>Camera…</option>
                        {liveCameras.map(camera => <option key={camera.id} value={camera.id}>{camera.label}</option>)}
                      </select>}
                    </div>
                    {state.led.customMediaType === 'video' && !liveVideo && <label className="capture-video-position">
                      <input type="checkbox" checked={captureVideoPosition} onChange={e => onCaptureVideoPosition(e.target.checked)} />
                      Store cues at current video position
                    </label>}
                    <ErrorBoundary
                      label="Wall cues"
                      fallback={
                        <div className="rounded border border-white/10 bg-black/30 px-2.5 py-2 text-[11px] text-zinc-400" data-testid="wall-cues-fallback">
                          Wall cues failed to load. Reload to retry.
                        </div>
                      }
                    >
                      <SecondaryScreenCues
                        stage={stage}
                        playheadMs={take.timeMs}
                        readPlayhead={take.playhead}
                        onApplyEvent={onApplyWallCue}
                        onRemoveEvent={onRemoveWallCue}
                      />
                    </ErrorBoundary>
                  </div>
                </div>
              </div>
            )}

            {tab === 'cameras' && cameraTrack && (
              <React.Suspense
                fallback={
                  <div className="p-3 font-mono-tech text-[11px] text-zinc-400">
                    Loading camera track…
                  </div>
                }
              >
                <LazyConsolePanel {...cameraTrack} />
              </React.Suspense>
            )}

            {tab === 'spectacle' && spectacle && <React.Suspense><LazyConsolePanel spectacle={spectacle} /></React.Suspense>}
          </div>

          {/* RIGHT WORKSPACE: Always-Live Momentary Flash / Bump Bank */}
          <div className="bump-bank border-t lg:border-t-0 lg:border-l border-white/10 pt-2 lg:pt-0 lg:pl-2.5 flex flex-col justify-between gap-1.5">
            <button
              data-editor-blackout-space
              aria-label="Operator blackout hold"
              aria-pressed={operatorBlackout}
              onClick={onOperatorBlackout}
              className={`w-full py-2 rounded-lg font-mono-tech font-bold text-xs tracking-wider border flex items-center justify-center gap-2 transition cursor-pointer ${
                operatorBlackout
                  ? 'bg-rose-600 text-white border-rose-300 shadow-[0_0_20px_rgba(244,63,94,0.65)] animate-pulse'
                  : 'bg-rose-950/50 text-rose-300 border-rose-500/40 hover:bg-rose-900/60'
              }`}
            >
              <Power className="w-4 h-4" />
              {operatorBlackout ? `BLACKOUT HOLD ACTIVE [${blackoutKey}]` : `BLACKOUT HOLD [${blackoutKey}]`}
            </button>

            <div className="grid grid-cols-2 gap-1.5 flex-1">
              <BumpButton
                label="BLINDERS"
                hotkey="B"
                active={bump.blinder}
                accent="amber"
                icon={<Flame className="w-3.5 h-3.5" />}
                onDown={() => onSetBump('blinder', true)}
                onUp={() => onSetBump('blinder', false)}
              />
              <BumpButton
                label="STROBE"
                hotkey="SHIFT+S"
                active={bump.strobe}
                accent="white"
                icon={<Zap className="w-3.5 h-3.5" />}
                onDown={() => onSetBump('strobe', true)}
                onUp={() => onSetBump('strobe', false)}
              />
              <BumpButton
                label="CO2 CRYO"
                disabledReason={noCo2}
                hotkey="C"
                active={bump.co2}
                accent="sky"
                icon={<Wind className="w-3.5 h-3.5" />}
                onDown={() => onSetBump('co2', true)}
                onUp={() => onSetBump('co2', false)}
              />
              <BumpButton
                label="SMOKE"
                disabledReason={noSmoke}
                hotkey="F"
                active={bump.smoke}
                accent="slate"
                icon={<Wind className="w-3.5 h-3.5" />}
                onDown={() => onSetBump('smoke', true)}
                onUp={() => onSetBump('smoke', false)}
              />
              <BumpButton
                label="LASER HIT"
                disabledReason={noLaser}
                hotkey="L"
                active={bump.laser}
                accent="emerald"
                icon={<Sparkles className="w-3.5 h-3.5" />}
                onDown={() => onSetBump('laser', true)}
                onUp={() => onSetBump('laser', false)}
              />
              <BumpButton
                label="RIG DROP"
                disabledReason={!hasMotorizedPods ? 'This stage has no motorized trusses.' : undefined}
                hotkey="SHIFT+D"
                active={bump.motorDrop}
                accent="fuchsia"
                icon={<ArrowDown className="w-3.5 h-3.5" />}
                onDown={() => onSetBump('motorDrop', true)}
                onUp={() => onSetBump('motorDrop', false)}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
};

const TabBtn: React.FC<{
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  shortLabel: string;
  phone: boolean;
  accent: 'cyan' | 'purple' | 'emerald' | 'amber' | 'sky';
  testId?: string;
}> = ({ active, onClick, icon, label, shortLabel, phone, accent, testId }) => {
  const styles = {
    cyan: 'bg-cyan-500/20 text-cyan-200 border-cyan-400/60',
    purple: 'bg-purple-500/20 text-purple-200 border-purple-400/60',
    emerald: 'bg-emerald-500/20 text-emerald-200 border-emerald-400/60',
    amber: 'bg-amber-500/20 text-amber-200 border-amber-400/60',
    sky: 'bg-sky-500/20 text-sky-200 border-sky-400/60',
  }[accent];

  return (
    <button
      data-testid={testId}
      onClick={onClick}
      aria-pressed={active}
      aria-label={label}
      className={`desk-tab px-2.5 py-1 rounded-md text-[11px] font-mono-tech font-semibold flex items-center gap-1.5 border transition cursor-pointer ${
        active ? styles : 'bg-transparent border-transparent text-zinc-400 hover:text-white hover:bg-white/5'
      }`}
    >
      {icon}
      <span>{phone ? shortLabel : label}</span>
    </button>
  );
};

const InlineSlider: React.FC<{
  label: string;
  value: number;
  display?: string;
  color: string;
  onChange: (v: number) => void;
  disabledReason?: string;
}> = ({ label, value, display, color, onChange, disabledReason }) => (
  <div className="flex flex-col gap-0.5" title={disabledReason}>
    <div className="flex justify-between items-center font-mono-tech text-[9px]">
      <span className="text-zinc-400 uppercase">{label}</span>
      <span className="slider-readout" style={{ "--readout-color": color } as React.CSSProperties}>{display ?? `${Math.round(value * 100)}%`}</span>
    </div>
    <input
      type="range"
      aria-label={label}
      aria-valuetext={display ?? `${Math.round(value * 100)} percent`}
      min={0}
      max={1}
      step={0.01}
      value={Math.max(0, Math.min(1, value))}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      disabled={!!disabledReason}
      title={disabledReason}
      className="console-slider w-full disabled:opacity-50"
    />
  </div>
);

const VerticalDmxFader: React.FC<{
  label: string;
  value: number;
  onChange: (v: number) => void;
}> = ({ label, value, onChange }) => (
  <div className="flex flex-col items-center gap-1">
    <span className="font-mono-tech text-[9px] text-cyan-300">{Math.round(value * 255)}</span>
    <input
      type="range"
      min={0}
      max={1}
      step={0.01}
      aria-label={label}
      aria-valuetext={String(Math.round(value * 255))}
      value={value}
      onChange={(e) => onChange(parseFloat(e.target.value))}
      className="vertical-fader"
    />
    <span className="font-mono-tech text-[9px] font-bold text-zinc-200 leading-none">{label}</span>
  </div>
);

const BumpButton: React.FC<{
  label: string;
  hotkey: string;
  active: boolean;
  accent: 'amber' | 'white' | 'sky' | 'slate' | 'emerald' | 'fuchsia';
  icon: React.ReactNode;
  onDown: () => void;
  onUp: () => void;
  disabledReason?: string;
}> = ({ label, hotkey, active, accent, icon, onDown, onUp, disabledReason }) => {
  const activeMap = {
    amber: 'bg-amber-400 text-black border-amber-200 shadow-[0_0_18px_rgba(251,191,36,0.7)]',
    white: 'bg-white text-black border-white shadow-[0_0_20px_rgba(255,255,255,0.85)]',
    sky: 'bg-sky-400 text-black border-sky-200 shadow-[0_0_18px_rgba(56,189,248,0.75)]',
    slate: 'bg-slate-300 text-black border-white shadow-[0_0_14px_rgba(203,213,225,0.6)]',
    emerald: 'bg-emerald-400 text-black border-emerald-200 shadow-[0_0_18px_rgba(16,185,129,0.75)]',
    fuchsia: 'bg-fuchsia-400 text-black border-fuchsia-200 shadow-[0_0_18px_rgba(232,121,249,0.75)]',
  }[accent];

  return (
    <button
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        onDown();
      }}
      onPointerUp={onUp}
      onPointerCancel={onUp}
      onLostPointerCapture={onUp}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          event.stopPropagation();
          if (!event.repeat) onDown();
        }
      }}
      onKeyUp={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onUp();
        }
      }}
      onBlur={() => { if (active) onUp(); }}
      aria-pressed={active}
      disabled={!!disabledReason} title={disabledReason}
      className={`bump-btn disabled:opacity-50 rounded-lg border px-2 py-1.5 font-mono-tech text-[10px] font-bold flex items-center justify-between transition cursor-pointer ${
        active
          ? activeMap
          : 'bg-black/50 border-white/15 text-zinc-200 hover:bg-white/10 hover:border-white/30'
      }`}
    >
      <span className="flex items-center gap-1">
        {icon}
        {label}
      </span>
      <span className="opacity-65 text-[9px]">[{hotkey}]</span>
    </button>
  );
};
