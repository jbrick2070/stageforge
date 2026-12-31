import React, { useEffect, useRef, useState } from 'react';
import {
  AudioLines, Camera, ChevronDown, ChevronLeft, ChevronRight, CircleHelp, Clock, DollarSign, DraftingCompass, Eye, EyeOff, Film, Glasses, Layers, ListVideo, Mic, Monitor, Music2, Pause,
  Play, Power, Radio, Redo2, RotateCcw, Undo2, Ruler, ShieldCheck, SlidersHorizontal, Sparkles, Upload, Wrench, FolderOpen, LocateFixed,
} from 'lucide-react';
import { AudioMetrics, CameraPreset, MusicRef } from '../types/show';
import { useLive, type LiveStore } from '../state/liveTelemetry';
import type { BeatGridStatus, LiveBpmStatus } from '../audio/tempoEngine';
import type { ClockMode } from '../showControl/clockOwner';
import type { UiDensity } from '../data/uiDensity';
import { DisplaySettingsPopover, type DisplaySettingsPopoverProps } from './DisplaySettingsPopover';
import { DETROIT_CONCERT_ACTS, getConcertAct } from '../data/concertSetlist';
import { formatDprLabel, useViewportResolution } from '../hooks/useViewportResolution';
import { XR_TAKE_PLAYBACK_ENABLED } from '../xr/xrTakeFlag';
import { deferredComponent } from './deferred';
import { ErrorBoundary } from './ErrorBoundary';
import type { SongTimelinePart } from '../audio/AudioEngine';
import type { DemoSectionId } from '../data/demoShow';

const SongPartsStrip = deferredComponent(() => import('./SongPartsStrip').then((m) => m.SongPartsStrip));
const BuildTransportMore = deferredComponent(() => import('./EasyBuildPanel').then((m) => m.BuildTransportMore));

// Popovers and floating stage banners share the toolbar's bottom edge, even when its buttons wrap.
export function fitTransportPopovers(header: HTMLElement | null) {
  if (!header) return;
  const workstation = header.closest<HTMLElement>('.stage-workstation');
  const measure = () => {
    const height = `${header.offsetHeight}px`;
    header.style.setProperty('--transport-height', height);
    workstation?.style.setProperty('--transport-height', height);
  };
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(header, { box: 'border-box' });
  return () => {
    observer.disconnect();
    workstation?.style.removeProperty('--transport-height');
  };
}

export interface TempoControlProps {
  trackLocked: boolean;
  hasAudio: boolean;
  canHalfTime: boolean;
  canDoubleTime: boolean;
  onTapTempo: () => void;
  onHalfTime: () => void;
  onDoubleTime: () => void;
  beatGridStatus: BeatGridStatus;
  onNudgeGrid: (deltaMs: number) => void;
  onSetDownbeat: () => void;
  liveBpmStatus: LiveBpmStatus;
  followLiveBpm: boolean;
  onToggleFollowLiveBpm: () => void;
}

export interface ConcertControlProps {
  activeActIndex: number | null;
  autoAdvance: boolean;
  loading: boolean;
  onStartAct: (actIndex: number) => void;
  onToggleAutoAdvance: () => void;
  onExitConcert?: () => void;
}

export interface RecordedTakeMenuProps {
  durationMs: number;
  eventCount: number;
  playing: boolean;
  recording: boolean;
  canPlay: boolean;
  onPlay: () => void;
  onPlayInVr?: () => void;
}

interface TopBarProps {
  showcase?: boolean;
  fpsStore: LiveStore<number>;
  fixtureCount: number;
  laserCount: number;
  audioStore: LiveStore<AudioMetrics>;
  getLinkedMusic: () => MusicRef;
  getTrackDuration: () => number;
  onSeekTrack: (seconds: number) => void;
  getSongTimeline?: () => readonly SongTimelinePart[] | null;
  onSetPartMood?: (index: number, role?: DemoSectionId) => void;
  volume: number;
  bpm: number;
  tempo: TempoControlProps;
  openingBar?: number;
  openingTotalBars?: number;
  openingBeforeDownbeat?: boolean;
  blackout: boolean;
  operatorBlackout?: boolean;
  onOperatorBlackout?: () => void;
  autoDirector: boolean;
  audioReactive: boolean;
  activeCamera: CameraPreset;
  rigDrawerOpen: boolean;
  dmxDrawerOpen: boolean;
  psnPanelOpen?: boolean;
  showControlOpen: boolean;
  clockMode: ClockMode;
  costModalOpen: boolean;
  oneNightCostLabel: string;
  cinemaMode: boolean;
  measureEnabled?: boolean;
  preflightLabel?: string;
  preflightStatus?: 'not_checked' | 'blocked' | 'warnings' | 'passed';
  availableDemoTrackTitle?: string | null;
  demoTrackSectionCount?: number;
  demoTrackLoading?: boolean;
  demoTrackProgress?: number | null;
  concert?: ConcertControlProps;
  recordedTake?: RecordedTakeMenuProps;
  onNavigateVrLink?: (href: string) => void;
  takeTransport?: {
    targeted: boolean;
    playing: boolean;
    canResume: boolean;
  };
  onTogglePlay: () => void;
  onStartDemo: () => void;
  onStartDemoTrack?: () => void;
  onJumpDemoSection?: (delta: -1 | 1) => void;
  onUndo?: () => void;
  onRedo?: () => void;
  layerMenu?: React.ReactNode;
  linkedViews?: React.ReactNode;
  onDesignStage: () => void;
  onShowFiles: () => void;
  onUploadAudio: (file: File) => void;
  onToggleMic: () => void;
  onToggleSystemAudio: () => void;
  onVolumeChange: (v: number) => void;
  onBpmChange: (bpm: number) => void;
  onToggleAutoDirector: () => void;
  onToggleAudioReactive: () => void;
  onSelectCamera: (cam: CameraPreset) => void;
  onToggleRigDrawer: () => void;
  onToggleDmxDrawer: () => void;
  onTogglePsnPanel?: () => void;
  onToggleShowControl: () => void;
  onToggleCostModal: () => void;
  onToggleCinemaMode: () => void;
  onToggleMeasure?: () => void;
  onOpenPreflight?: () => void;
  helpOpen?: boolean;
  onToggleHelp?: (trigger?: HTMLButtonElement | null) => void;
  captureOpen?: boolean;
  captureRecording?: boolean;
  onToggleCapture?: () => void;
  audioOpenRequest?: number;
  displaySettings?: DisplaySettingsPopoverProps;
  uiDensity?: UiDensity;
  proAllowed?: boolean;
  onChangeUiDensity?: (density: UiDensity) => void;
  studioMode?: 'build' | 'light';
  easyBuildOpen?: boolean;
  onOpenEasyBuild?: () => void;
  buildLabel?: 'Build' | 'Remix' | 'Change stage';
  onSelectLightMode?: () => void;
  onWalkInVr?: () => void;
}

export const CAMERAS: { id: CameraPreset; label: string }[] = [
  { id: 'foh', label: 'Front of house' },
  { id: 'front_row', label: 'Front row' },
  { id: 'wide_arena', label: 'Wide arena' },
  { id: 'stage_side', label: 'Stage side' },
  { id: 'overhead', label: 'Overhead' },
  { id: 'orbit', label: 'Orbit' },
  { id: 'pa_closeup', label: 'PA close-up' },
];

function clockTime(seconds: number) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

export const TopBar: React.FC<TopBarProps> = ({
  fpsStore, fixtureCount, laserCount, audioStore, getLinkedMusic, getTrackDuration, onSeekTrack, getSongTimeline, onSetPartMood, volume, bpm, tempo,
  showcase, openingBar, openingTotalBars, openingBeforeDownbeat, blackout, operatorBlackout = false, onOperatorBlackout, autoDirector, audioReactive,
  activeCamera, rigDrawerOpen, dmxDrawerOpen, psnPanelOpen, showControlOpen, clockMode, costModalOpen, oneNightCostLabel,
  cinemaMode, measureEnabled = false, preflightLabel, preflightStatus = 'not_checked', availableDemoTrackTitle, demoTrackSectionCount = 0, demoTrackLoading, demoTrackProgress, concert, recordedTake, onNavigateVrLink, takeTransport,
  onTogglePlay, onStartDemo, onStartDemoTrack, onJumpDemoSection, onUndo, onRedo, layerMenu, linkedViews, onDesignStage, onShowFiles, onUploadAudio, onToggleMic, onToggleSystemAudio, onVolumeChange, onBpmChange,
  onToggleAutoDirector, onToggleAudioReactive, onSelectCamera, onToggleRigDrawer,
  onToggleDmxDrawer, onTogglePsnPanel, onToggleShowControl, onToggleCostModal, onToggleCinemaMode, onToggleMeasure, onOpenPreflight, helpOpen = false, onToggleHelp, captureOpen = false, captureRecording = false, onToggleCapture, audioOpenRequest, displaySettings,
  uiDensity = 'full', proAllowed = true, onChangeUiDensity, studioMode = 'light', easyBuildOpen = false, onOpenEasyBuild, buildLabel = 'Build', onSelectLightMode, onWalkInVr,
}) => {
  const fps = useLive(fpsStore);
  const audio = useLive(audioStore);
  const viewportRes = useViewportResolution();
  const linkedMusic = getLinkedMusic();
  const trackDuration = getTrackDuration();
  const safeTrackDuration = Number.isFinite(trackDuration) && trackDuration > 0 ? trackDuration : 0;
  const fileRef = useRef<HTMLInputElement>(null);
  const audioPanelRef = useRef<HTMLDivElement>(null);
  const audioButtonRef = useRef<HTMLButtonElement>(null);
  const [audioOpen, setAudioOpen] = useState(false);
  const proMenuRef = useRef<HTMLDivElement>(null);
  const proButtonRef = useRef<HTMLButtonElement>(null);
  const [proMenuOpen, setProMenuOpen] = useState(false);
  const showsPanelRef = useRef<HTMLDivElement>(null);
  const showsButtonRef = useRef<HTMLButtonElement>(null);
  const [showsOpen, setShowsOpen] = useState(false);
  const focused = uiDensity === 'focused';
  const buildToolsEligible = focused && !proAllowed && easyBuildOpen;
  const lastAudioRequestRef = useRef(0);
  useEffect(() => {
    if (!audioOpenRequest || audioOpenRequest === lastAudioRequestRef.current || cinemaMode) return;
    lastAudioRequestRef.current = audioOpenRequest;
    setAudioOpen(true);
    const frame = requestAnimationFrame(() => {
      const target = audioPanelRef.current?.querySelector<HTMLElement>('#sound-settings button, #sound-settings input');
      target?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [audioOpenRequest, cinemaMode]);
  useEffect(() => {
    if (!audioOpen) return;
    const closeOutside = (e: PointerEvent) => {
      if (e.target instanceof Node && !audioPanelRef.current?.contains(e.target)) setAudioOpen(false);
    };
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAudioOpen(false);
        audioButtonRef.current?.focus();
      }
    };
    window.addEventListener('pointerdown', closeOutside);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [audioOpen]);

  useEffect(() => {
    if (!proMenuOpen) return;
    const closeOutside = (e: PointerEvent) => {
      if (e.target instanceof Node && !proMenuRef.current?.contains(e.target)) setProMenuOpen(false);
    };
    const closeOnEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        setProMenuOpen(false);
        proButtonRef.current?.focus();
      }
    };
    const focusFrame = requestAnimationFrame(() => {
      const first = proMenuRef.current?.querySelector<HTMLElement>('#pro-tools-menu button:not(:disabled), #pro-tools-menu a[href]');
      first?.focus();
    });
    window.addEventListener('pointerdown', closeOutside);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      cancelAnimationFrame(focusFrame);
      window.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [proMenuOpen]);

  useEffect(() => {
    if ((!focused || !proAllowed) && proMenuOpen) setProMenuOpen(false);
  }, [focused, proAllowed, proMenuOpen]);

  useEffect(() => {
    setShowsOpen(false);
  }, [cinemaMode]);

  useEffect(() => {
    if (!showsOpen) return;
    const closeOutside = (e: PointerEvent) => {
      if (e.target instanceof Node && !showsPanelRef.current?.contains(e.target)) setShowsOpen(false);
    };
    const closeOnWindowEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented) {
        e.preventDefault();
        setShowsOpen(false);
        showsButtonRef.current?.focus();
      }
    };
    const focusFrame = requestAnimationFrame(() => {
      const first = showsPanelRef.current?.querySelector<HTMLElement>('#shows-picker-menu button:not(:disabled), #shows-picker-menu a[href]');
      first?.focus();
    });
    window.addEventListener('pointerdown', closeOutside);
    window.addEventListener('keydown', closeOnWindowEscape);
    return () => {
      cancelAnimationFrame(focusFrame);
      window.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('keydown', closeOnWindowEscape);
    };
  }, [showsOpen]);

  const demoTrackActive = Boolean(audio.demoTrackTitle);
  const tempoLocked = demoTrackActive;
  const canPrevSection = demoTrackActive && !!audio.demo && !audio.demo.beforeDownbeat &&
    (audio.demo.sectionIndex > 0 || audio.demo.stepInSection >= 16);
  const canNextSection = demoTrackActive && !!audio.demo &&
    (audio.demo.beforeDownbeat || audio.demo.sectionIndex < demoTrackSectionCount - 1);
  const takePrimaryActive = Boolean(takeTransport?.targeted);
  const primaryPlaying = takePrimaryActive ? Boolean(takeTransport?.playing) : audio.playing;
  const playLabel = takePrimaryActive
    ? (takeTransport?.playing ? 'Pause' : 'Resume')
    : audio.playing ? 'Pause' : audio.demo?.finished
      ? (demoTrackActive ? 'Replay track' : 'Replay demo') :
      audio.source === 'synth' || (linkedMusic.kind === 'demo' && (linkedMusic.demoStep ?? 0) > 0) ? 'Resume demo' :
      audio.source === 'file' || linkedMusic.kind === 'file' ? 'Play track' : linkedMusic.kind === 'live' ? 'Live input' : 'Play demo';
  const loadingLabel = demoTrackProgress != null ? `Loading ${Math.round(demoTrackProgress * 100)}%` : 'Loading…';
  const playButton = (
    <button type="button" data-help-play="true" className={`transport-btn play-btn ${playLabel === 'Play demo' ? 'play-demo-primary' : ''}`} onClick={onTogglePlay}
      title={showcase && playLabel === 'Play demo' ? 'Start the Signal Tower show and its dark opening' : undefined}
      aria-busy={demoTrackLoading || undefined} aria-disabled={demoTrackLoading || undefined}
      aria-label={demoTrackLoading ? `${loadingLabel} demo track` : undefined}>
      {primaryPlaying && !demoTrackLoading ? <Pause /> : <Play />} {demoTrackLoading ? loadingLabel : playLabel}
    </button>
  );

  const xrHref = `${import.meta.env.BASE_URL}xr-show.html`;
  const closeShowsMenu = (restoreFocus = true) => {
    setShowsOpen(false);
    if (restoreFocus) showsButtonRef.current?.focus();
  };
  const showsPicker = (
    <div
      ref={showsPanelRef}
      className={`shows-picker-wrap${cinemaMode ? ' is-cinema' : ''}`}
      onKeyDown={(e) => {
        if (!showsOpen) return;
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          closeShowsMenu(true);
          return;
        }
        if (e.key === 'Tab') {
          const dialog = showsPanelRef.current?.querySelector<HTMLElement>('#shows-picker-menu');
          if (!dialog) return;
          const focusables = Array.from(
            dialog.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled)'),
          );
          if (focusables.length === 0) return;
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      }}
      onBlur={(e) => {
        if (!showsOpen) return;
        const next = e.relatedTarget as Node | null;
        if (next && !showsPanelRef.current?.contains(next)) {
          setShowsOpen(false);
        }
      }}
    >
      <button
        ref={showsButtonRef}
        type="button"
        className={`transport-btn shows-picker-btn${concert?.activeActIndex !== null && concert?.activeActIndex !== undefined ? ' is-concert-active' : ''}`}
        data-testid="shows-picker-toggle"
        aria-label="Shows and demos"
        aria-haspopup="dialog"
        aria-controls="shows-picker-menu"
        aria-expanded={showsOpen}
        title="Recorded shows & demos — Detroit 7-Act Concert, Signal Tower, Synth Demo, 360° VR"
        onClick={() => {
          setAudioOpen(false);
          setProMenuOpen(false);
          setShowsOpen((v) => !v);
        }}
      >
        <ListVideo aria-hidden="true" />
        <span className="transport-extra-label shows-picker-label">Shows</span>
        <ChevronDown aria-hidden="true" className="shows-caret" />
      </button>
      {showsOpen && (
        <section
          id="shows-picker-menu"
          role="dialog"
          aria-label="Shows and recorded demos"
          data-testid="shows-picker-menu"
          className={`audio-popover shows-picker-popover${cinemaMode ? ' is-cinema' : ''}`}
        >
          <div className="pro-tools-header">
            <strong>Shows &amp; Recorded Demos</strong>
            <span>Switch timelines, venues &amp; 360° VR concerts</span>
          </div>
          {recordedTake && (
            <div className="pro-tools-section" role="group" aria-label="This show recorded take">
              <span className="pro-tools-section-label">
                This show · Recorded take ({clockTime(recordedTake.durationMs / 1000)} · {recordedTake.eventCount} {recordedTake.eventCount === 1 ? 'event' : 'events'})
              </span>
              <div className="audio-options demo-choices">
                <button
                  type="button"
                  className="transport-btn play-btn"
                  data-testid="shows-play-recorded-take"
                  disabled={!recordedTake.canPlay || recordedTake.recording}
                  onClick={() => {
                    closeShowsMenu(true);
                    recordedTake.onPlay();
                  }}
                >
                  <Play aria-hidden="true" />
                  {recordedTake.playing ? 'Pause take' : 'Play recorded take'}
                </button>
                {XR_TAKE_PLAYBACK_ENABLED && recordedTake.onPlayInVr && (
                  <button
                    type="button"
                    className="transport-btn shows-vr-link"
                    data-testid="shows-vr-recorded-take"
                    disabled={recordedTake.recording}
                    onClick={() => {
                      closeShowsMenu(true);
                      recordedTake.onPlayInVr?.();
                    }}
                  >
                    <Glasses aria-hidden="true" />
                    Play in VR →
                  </button>
                )}
              </div>
            </div>
          )}
          {concert && (
            <div className="concert-popover-section" role="group" aria-label="Detroit 7-Act Concert shows">
              <div className="concert-header">
                <strong>Detroit · 7-Act Concert</strong>
                <span>
                  {concert.activeActIndex !== null
                    ? `Playing Act ${concert.activeActIndex + 1}/7 · ${getConcertAct(concert.activeActIndex).venueLabel}`
                    : '7 original tracks · 6 transforming venues'}
                </span>
              </div>
              <div className="audio-options">
                <button
                  type="button"
                  className="transport-btn play-btn"
                  data-testid="shows-start-detroit"
                  disabled={concert.loading}
                  onClick={() => {
                    closeShowsMenu(true);
                    concert.onStartAct(concert.activeActIndex ?? 0);
                  }}
                >
                  <Play aria-hidden="true" />
                  {concert.activeActIndex !== null ? `Restart Act ${concert.activeActIndex + 1}` : 'Play Detroit · 7 Acts'}
                </button>
                {concert.activeActIndex !== null && concert.onExitConcert && (
                  <button
                    type="button"
                    className="transport-btn"
                    data-testid="shows-exit-detroit"
                    disabled={concert.loading}
                    onClick={() => {
                      closeShowsMenu(true);
                      concert.onExitConcert?.();
                    }}
                  >
                    Exit Detroit
                  </button>
                )}
              </div>
              <div className="concert-acts-grid" role="group" aria-label="Choose Detroit concert act">
                {DETROIT_CONCERT_ACTS.map((act, idx) => (
                  <button
                    key={act.id}
                    type="button"
                    className="transport-btn concert-act-btn"
                    aria-pressed={concert.activeActIndex === idx}
                    disabled={concert.loading}
                    title={`Act ${act.actNumber}: ${act.title} (${act.venueLabel})`}
                    onClick={() => {
                      closeShowsMenu(true);
                      concert.onStartAct(idx);
                    }}
                  >
                    {act.actNumber}
                  </button>
                ))}
              </div>
              <div className="concert-footer">
                <label className="concert-auto-toggle" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minHeight: '36px' }}>
                  <input
                    type="checkbox"
                    checked={concert.autoAdvance}
                    onChange={concert.onToggleAutoAdvance}
                  />
                  <span>Auto-advance</span>
                </label>
                <a
                  href={`${xrHref}?concert=detroit&act=${(concert.activeActIndex ?? 0) + 1}`}
                  className="concert-vr-link"
                  style={{ display: 'inline-flex', alignItems: 'center', minHeight: '36px', padding: '0 8px' }}
                  onClick={(e) => {
                    if (onNavigateVrLink && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                      e.preventDefault();
                      closeShowsMenu(false);
                      onNavigateVrLink(`${xrHref}?concert=detroit&act=${(concert.activeActIndex ?? 0) + 1}`);
                    }
                  }}
                >
                  Detroit in 360° VR →
                </a>
              </div>
            </div>
          )}
          <div className="pro-tools-section">
            <span className="pro-tools-section-label">Signal Tower · Recorded Timelines</span>
            <div className="audio-options demo-choices">
              {availableDemoTrackTitle && onStartDemoTrack && (
                <button
                  type="button"
                  className="transport-btn"
                  data-testid="shows-start-signal-tower"
                  disabled={demoTrackLoading}
                  title={availableDemoTrackTitle}
                  onClick={() => {
                    closeShowsMenu(true);
                    onStartDemoTrack();
                  }}
                >
                  <Music2 aria-hidden="true" />
                  Signal Tower · Full Demo Track
                </button>
              )}
              <button
                type="button"
                className="transport-btn"
                data-testid="shows-start-synth-demo"
                onClick={() => {
                  closeShowsMenu(true);
                  onStartDemo();
                }}
              >
                <Play aria-hidden="true" />
                Signal Tower · Synth Timeline
              </button>
              <a
                href={`${xrHref}?show=signal-tower`}
                className="transport-btn shows-vr-link"
                onClick={(e) => {
                  if (onNavigateVrLink && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                    e.preventDefault();
                    closeShowsMenu(false);
                    onNavigateVrLink(`${xrHref}?show=signal-tower`);
                  }
                }}
              >
                <Glasses aria-hidden="true" />
                Signal Tower in 360° VR →
              </a>
            </div>
          </div>
        </section>
      )}
    </div>
  );

  if (cinemaMode) {
    return (
      <>
        <div className="cinema-tools">
          {playButton}
          {showsPicker}
          <button
            type="button"
            data-help-cinema-desk="true"
            data-hud-toggle="true"
            data-hud-state="hidden"
            onClick={onToggleCinemaMode}
            className="transport-btn hud-eye-btn"
            title="Show desk (H)"
          >
            <Eye aria-hidden="true" /> Show desk
          </button>
          {onToggleHelp && (
            <button
              type="button"
              className="transport-btn help-btn"
              data-help-trigger="cinema"
              aria-label="Help and tutorial"
              aria-expanded={helpOpen}
              title="Help & interactive workflow guide"
              onClick={(e) => onToggleHelp(e.currentTarget)}
            >
              <CircleHelp aria-hidden="true" /><span className="help-label">Help</span>
            </button>
          )}
        </div>
        {onOperatorBlackout && (
          <button
            type="button"
            data-testid="cinema-blackout"
            data-editor-blackout-space
            aria-pressed={operatorBlackout}
            className="transport-btn cinema-blackout"
            title={operatorBlackout ? 'Release blackout (K)' : 'Blackout (K)'}
            onClick={onOperatorBlackout}
          >
            <Power aria-hidden="true" />
            <span className="cinema-blackout-label">{operatorBlackout ? 'Lights back on' : 'Blackout'}</span>
          </button>
        )}
        {onOpenEasyBuild && !helpOpen && (
          <button
            type="button"
            data-testid="cinema-build"
            className="transport-btn cinema-build"
            aria-label={buildLabel}
            title={
              buildLabel === 'Remix'
                ? 'Remix: change this stage and make it yours'
                : buildLabel === 'Change stage'
                  ? 'Change stage: pick another one, your song keeps playing'
                  : 'Build: make your own stage'
            }
            onClick={onOpenEasyBuild}
          >
            <DraftingCompass aria-hidden="true" />
            <span className="cinema-build-label">{buildLabel}</span>
          </button>
        )}
      </>
    );
  }

  const openingNotice = openingBeforeDownbeat
    ? 'Opening blackout · Count-in'
    : openingBar
      ? `Opening blackout · Bar ${openingBar} of ${openingTotalBars ?? 2}`
      : null;

  const anyProActive = rigDrawerOpen || dmxDrawerOpen || Boolean(psnPanelOpen) || showControlOpen || costModalOpen || measureEnabled;

  const captureButton = onToggleCapture ? (
    <button
      type="button"
      className={`transport-btn${captureRecording ? ' preflight-status-btn' : ''}`}
      data-testid="topbar-capture-toggle"
      aria-label={captureRecording ? 'Capture and saved shots (recording active)' : 'Capture and saved shots'}
      aria-expanded={captureOpen}
      title="Saved camera shots, 1080p/4K PNG stills & Real-Time Recording"
      onClick={onToggleCapture}
    >
      <Film aria-hidden="true" />
      {captureRecording && (
        <span
          className="preflight-status-dot"
          style={{ background: '#f43f5e' }}
          aria-hidden="true"
        />
      )}
      <span className="tool-name-detail">{captureRecording ? 'REC' : 'Capture'}</span>
    </button>
  ) : null;

  const helpButton = onToggleHelp ? (
    <button
      type="button"
      className="transport-btn help-btn"
      data-help-trigger="desk"
      aria-label="Help and tutorial"
      aria-expanded={helpOpen}
      title="Help & interactive workflow guide"
      onClick={(e) => onToggleHelp(e.currentTarget)}
    >
      <CircleHelp aria-hidden="true" /><span className="help-label">Help</span>
    </button>
  ) : null;

  return (
    <header ref={fitTransportPopovers} className="stage-transport" data-ui-density={uiDensity}
      data-compact-build={buildToolsEligible || undefined}>
      <div className="transport-brand">
        <Layers aria-hidden="true" />
        <div>
          <h1>Stageforge <span>3D</span></h1>
          <p>{blackout ? 'Master blackout' : openingNotice ??
            <>{fixtureCount} fixtures <i>·</i> {laserCount} lasers <i>·</i> <span className="transport-fps">{fps}</span> fps<span className="transport-res-indicator" data-testid="ui-resolution-indicator" title={`UI viewport ${viewportRes.width}×${viewportRes.height} CSS px (${viewportRes.renderWidth}×${viewportRes.renderHeight} physical px @ ${formatDprLabel(viewportRes.dpr)})`}> <i>·</i> {viewportRes.width}×{viewportRes.height}{viewportRes.dpr !== 1 ? ` @${formatDprLabel(viewportRes.dpr)}` : ''}</span></>}</p>
        </div>
        {!focused && onChangeUiDensity && (
          <button
            type="button"
            className="studio-mode-pill mode-easy-btn"
            data-testid="mode-rail-easy"
            aria-label="Easy"
            title="Easy: back to Watch, Lights and Build"
            onClick={() => onChangeUiDensity('focused')}
          >
            <Sparkles aria-hidden="true" />
            <span className="mode-pill-label">Easy</span>
          </button>
        )}
      </div>
      {focused && (
        <div className="studio-mode-rail" role="group" aria-label="Studio modes" data-testid="studio-mode-rail">
          <button
            type="button"
            className="studio-mode-pill"
            data-testid="mode-rail-watch"
            aria-pressed={false}
            title="Watch: just the show (H)"
            onClick={onToggleCinemaMode}
          >
            <Eye aria-hidden="true" />
            <span className="mode-pill-label">Watch</span>
          </button>
          <button
            type="button"
            className="studio-mode-pill"
            data-testid="mode-rail-light"
            aria-pressed={studioMode === 'light'}
            title="Lights: lighting desk, looks and cues"
            onClick={() => onSelectLightMode?.()}
          >
            <Sparkles aria-hidden="true" />
            <span className="mode-pill-label">Lights</span>
          </button>
          <button
            type="button"
            className="studio-mode-pill"
            data-testid="mode-rail-build"
            aria-pressed={studioMode === 'build'}
            title="Build stages, trusses, fixtures & custom 3D models"
            onClick={onOpenEasyBuild ?? onDesignStage}
          >
            <DraftingCompass aria-hidden="true" />
            <span className="mode-pill-label">Build</span>
          </button>
          {proAllowed && onChangeUiDensity && (
            <button
              type="button"
              className="studio-mode-pill"
              data-testid="mode-rail-pro"
              aria-pressed={false}
              title="Pro: the full studio toolbar"
              onClick={() => onChangeUiDensity('full')}
            >
              <Wrench aria-hidden="true" />
              <span className="mode-pill-label">Pro</span>
            </button>
          )}
          <a
            href={xrHref}
            className="studio-mode-pill is-vr"
            data-testid="mode-rail-vr"
            title="Walk this stage in 360° VR or fullscreen cinema"
            onClick={(e) => {
              if (onWalkInVr) {
                e.preventDefault();
                onWalkInVr();
              }
            }}
          >
            <Glasses aria-hidden="true" />
            <span className="mode-pill-label">Walk in VR</span>
          </a>
        </div>
      )}
      <div className="transport-playback">
        {playButton}
        {showsPicker}
        {!focused && (
          <button type="button" className="transport-btn" aria-label="Design stage" title="Design stage" onClick={onDesignStage}>
            <DraftingCompass /><span className="transport-extra-label">Design stage</span>
          </button>
        )}
        <button type="button" className="transport-btn" aria-label="Show files" title="Show files" onClick={onShowFiles}>
          <FolderOpen/><span className="transport-extra-label">Files</span>
        </button>
        <div ref={audioPanelRef}>
          <button ref={audioButtonRef} type="button" className="transport-btn" aria-label="Audio settings"
            title="Audio settings" aria-controls="sound-settings" aria-expanded={audioOpen}
            onClick={() => { setShowsOpen(false); setProMenuOpen(false); setAudioOpen(!audioOpen); }}>
            <SlidersHorizontal /><span className="transport-extra-label">Audio</span>
          </button>
          {audioOpen && (
            <section id="sound-settings" aria-label="Audio settings" className="audio-popover">
              <div className="audio-source">
                <AudioLines /><strong>{audio.source === 'none' ? linkedMusic.kind === 'file' ? linkedMusic.name : 'No audio loaded' : audio.trackName}</strong>
                <div className="audio-meter" aria-hidden="true">
                  {Array.from({ length: 12 }, (_, i) => (
                    <i key={i} style={{ height: `${Math.max(2, (audio.spectrum[i * 2] || 0) * 22)}px` }} />
                  ))}
                </div>
              </div>
              <div className="audio-options audio-inputs">
                <button className="transport-btn" onClick={() => fileRef.current?.click()}><Upload /> Load track</button>
                <button className="transport-btn" onClick={onToggleMic}
                  aria-pressed={audio.source === 'mic' && audio.liveInput !== 'system'}><Mic /> Mic input</button>
                <button className="transport-btn" onClick={onToggleSystemAudio} aria-pressed={audio.source === 'mic' && audio.liveInput === 'system'}
                  title="Follow what this computer is playing. Only the sound is used, and nothing is recorded."><Monitor /> Computer audio</button>
              </div>
              {linkedMusic.kind === 'file' && <>
                {safeTrackDuration > 0 && <label className="audio-level"><span>Position</span>
                  <input aria-label="Track position" type="range" min={0} max={safeTrackDuration} step={0.1}
                    value={Math.min(safeTrackDuration, Math.max(0, linkedMusic.offsetSeconds ?? 0))} onChange={e => onSeekTrack(Number(e.target.value))} />
                  <output>{clockTime(linkedMusic.offsetSeconds ?? 0)} / {clockTime(safeTrackDuration)}</output>
                </label>}
                {(() => {
                  const songParts = !demoTrackActive && audio.demo ? getSongTimeline?.() ?? null : null;
                  return songParts ? (
                    <ErrorBoundary label="Song parts" onReset={() => setAudioOpen(false)}>
                      <SongPartsStrip
                        parts={songParts}
                        activeIndex={audio.demo?.beforeDownbeat ? null : audio.demo?.sectionIndex ?? null}
                        onJump={(ms) => onSeekTrack(ms / 1000)}
                        onSetPartMood={onSetPartMood}
                      />
                    </ErrorBoundary>
                  ) : null;
                })()}
                {demoTrackActive && onJumpDemoSection && (
                  <div className="audio-options" role="group" aria-label="Demo track sections">
                    <button type="button" className="transport-btn" disabled={!canPrevSection} onClick={() => onJumpDemoSection(-1)} aria-label="Previous section">
                      <ChevronLeft /> Prev section
                    </button>
                    <button type="button" className="transport-btn" disabled={!canNextSection} onClick={() => onJumpDemoSection(1)} aria-label="Next section">
                      Next section <ChevronRight />
                    </button>
                  </div>
                )}
                <button className="transport-btn" onClick={() => onSeekTrack(0)}><RotateCcw /> Restart 0:00</button>
              </>}
              <div className="audio-options demo-choices" role="group" aria-label="Demo choices">
                <button type="button" className="transport-btn" onClick={() => {
                  setAudioOpen(false);
                  onStartDemo();
                  audioButtonRef.current?.focus();
                }}><Play /> {audio.source === 'synth' ? 'Restart synth demo' : 'Play synth demo'}</button>
                {availableDemoTrackTitle && onStartDemoTrack && (
                  <button type="button" className="transport-btn" disabled={demoTrackLoading}
                    title={availableDemoTrackTitle} onClick={() => {
                      setAudioOpen(false);
                      onStartDemoTrack();
                      audioButtonRef.current?.focus();
                    }}><Music2 /> {demoTrackActive ? 'Restart demo track' : 'Play demo track'}</button>
                )}
              </div>
              {concert && (
                <div className="concert-popover-section" role="group" aria-label="Detroit 7-Act Concert">
                  <div className="concert-header">
                    <strong>Detroit · 7-Act Concert</strong>
                    <span>
                      {concert.activeActIndex !== null
                        ? `Act ${concert.activeActIndex + 1}/7 · ${getConcertAct(concert.activeActIndex).venueLabel}`
                        : 'All 7 tracks · 6 transforming venues'}
                    </span>
                  </div>
                  <div className="audio-options">
                    <button
                      type="button"
                      className="transport-btn"
                      disabled={concert.loading}
                      onClick={() => concert.onStartAct(concert.activeActIndex ?? 0)}
                    >
                      <Play /> {concert.activeActIndex !== null ? `Restart Act ${concert.activeActIndex + 1}` : 'Play Concert · All 7 Acts'}
                    </button>
                    {concert.activeActIndex !== null && (
                      <>
                        <button
                          type="button"
                          className="transport-btn"
                          aria-label="Previous Act"
                          disabled={concert.loading || concert.activeActIndex <= 0}
                          onClick={() => concert.onStartAct(concert.activeActIndex! - 1)}
                        >
                          <ChevronLeft /> Prev
                        </button>
                        <button
                          type="button"
                          className="transport-btn"
                          aria-label="Next Act"
                          disabled={concert.loading || concert.activeActIndex >= DETROIT_CONCERT_ACTS.length - 1}
                          onClick={() => concert.onStartAct(concert.activeActIndex! + 1)}
                        >
                          Next <ChevronRight />
                        </button>
                      </>
                    )}
                  </div>
                  <div className="concert-acts-grid" role="group" aria-label="Jump to concert act">
                    {DETROIT_CONCERT_ACTS.map((act, idx) => (
                      <button
                        key={act.id}
                        type="button"
                        className="transport-btn concert-act-btn"
                        aria-pressed={concert.activeActIndex === idx}
                        disabled={concert.loading}
                        title={`Act ${act.actNumber}: ${act.title} (${act.venueLabel})`}
                        onClick={() => concert.onStartAct(idx)}
                      >
                        {act.actNumber}
                      </button>
                    ))}
                  </div>
                  <div className="concert-footer">
                    <label className="concert-auto-toggle" style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', minHeight: '36px' }}>
                      <input
                        type="checkbox"
                        checked={concert.autoAdvance}
                        onChange={concert.onToggleAutoAdvance}
                      />
                      <span>Auto-advance acts</span>
                    </label>
                    <a
                      href={`${xrHref}?concert=detroit&act=${(concert.activeActIndex ?? 0) + 1}`}
                      className="concert-vr-link"
                      style={{ display: 'inline-flex', alignItems: 'center', minHeight: '36px', padding: '0 8px' }}
                      onClick={(e) => {
                        if (onNavigateVrLink && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
                          e.preventDefault();
                          setAudioOpen(false);
                          onNavigateVrLink(`${xrHref}?concert=detroit&act=${(concert.activeActIndex ?? 0) + 1}`);
                        }
                      }}
                    >
                      Open in VR
                    </a>
                  </div>
                </div>
              )}
              <label className="audio-level"><span>Volume</span><input aria-label="Audio volume" type="range" min={0} max={1} step={0.02} value={volume}
                onChange={(e) => onVolumeChange(Number(e.target.value))} /><output>{Math.round(volume * 100)}%</output></label>
              <div className="audio-tempo">
                <span>{tempoLocked ? 'Track tempo' : 'Demo tempo'}</span>
                <button aria-label="Decrease tempo" disabled={tempoLocked} title={tempoLocked ? 'Locked to demo track map' : undefined} onClick={() => onBpmChange(bpm - 2)}>−</button>
                <output>{bpm} BPM</output>
                <button aria-label="Increase tempo" disabled={tempoLocked} title={tempoLocked ? 'Locked to demo track map' : undefined} onClick={() => onBpmChange(bpm + 2)}>+</button>
              </div>
              <div className="flex items-center gap-1" role="group" aria-label="Tap and scale tempo">
                <button type="button" className="transport-btn flex-1 justify-center" disabled={tempoLocked} onClick={tempo.onTapTempo} title={tempoLocked ? 'Locked to demo track map' : 'Tap tempo (key T)'}>Tap</button>
                <button
                  type="button"
                  className="transport-btn"
                  aria-label="Half time"
                  disabled={tempoLocked || !tempo.canHalfTime}
                  aria-disabled={tempoLocked || !tempo.canHalfTime}
                  title={tempoLocked ? 'Locked to demo track map' : tempo.canHalfTime ? 'Halve BPM' : 'Half time would fall below 70 BPM'}
                  onClick={() => { if (!tempoLocked && tempo.canHalfTime) tempo.onHalfTime(); }}
                >½×</button>
                <button
                  type="button"
                  className="transport-btn"
                  aria-label="Double time"
                  disabled={tempoLocked || !tempo.canDoubleTime}
                  aria-disabled={tempoLocked || !tempo.canDoubleTime}
                  title={tempoLocked ? 'Locked to demo track map' : tempo.canDoubleTime ? 'Double BPM' : 'Double time would exceed 180 BPM'}
                  onClick={() => { if (!tempoLocked && tempo.canDoubleTime) tempo.onDoubleTime(); }}
                >2×</button>
              </div>
              {tempo.beatGridStatus.state !== 'idle' && (
                <div className="rounded border border-white/10 bg-black/40 p-1.5 space-y-1 text-[10px] font-mono-tech">
                  <div className="audio-grid-summary flex items-center justify-between text-zinc-300">
                    <span>{tempoLocked ? 'Track grid' : 'Beat grid'}</span>
                    <span className="text-cyan-300">
                      {tempo.beatGridStatus.state === 'analyzing' && 'Analysing…'}
                      {tempo.beatGridStatus.state === 'ready' && `${tempo.beatGridStatus.grid.bpm.toFixed(1)} BPM · ${tempo.beatGridStatus.grid.offsetMs.toFixed(0)} ms`}
                      {tempo.beatGridStatus.state === 'too_long' && 'Too long'}
                      {tempo.beatGridStatus.state === 'unavailable' && 'Unavailable'}
                    </span>
                  </div>
                  {tempo.beatGridStatus.state === 'ready' && !tempoLocked && (
                    <div className="flex items-center gap-1">
                      <button type="button" className="px-1 py-0.5 rounded bg-white/10 hover:bg-white/20 text-zinc-200 cursor-pointer" onClick={() => tempo.onNudgeGrid(-50)}>−50</button>
                      <button type="button" className="px-1 py-0.5 rounded bg-white/10 hover:bg-white/20 text-zinc-200 cursor-pointer" onClick={() => tempo.onNudgeGrid(-10)}>−10</button>
                      <button type="button" className="px-1 py-0.5 rounded bg-white/10 hover:bg-white/20 text-zinc-200 cursor-pointer" onClick={() => tempo.onNudgeGrid(10)}>+10</button>
                      <button type="button" className="px-1 py-0.5 rounded bg-white/10 hover:bg-white/20 text-zinc-200 cursor-pointer" onClick={() => tempo.onNudgeGrid(50)}>+50</button>
                      <button type="button" className="ml-auto px-1.5 py-0.5 rounded bg-cyan-500/25 border border-cyan-400/50 text-cyan-200 cursor-pointer" onClick={tempo.onSetDownbeat}>Downbeat</button>
                    </div>
                  )}
                </div>
              )}
              <button className="transport-btn" aria-pressed={tempo.followLiveBpm} disabled={tempoLocked || (audio.source === 'none' && !tempo.followLiveBpm)} title={tempoLocked ? 'Locked to demo track map' : audio.source === 'none' ? 'Start an audio source first' : undefined} onClick={tempo.onToggleFollowLiveBpm}>
                <Clock /> Live BPM <strong>
                  {tempo.liveBpmStatus.state === 'unavailable'
                    ? 'N/A'
                    : tempo.followLiveBpm
                      ? (tempo.liveBpmStatus.state === 'locked'
                        ? `${tempo.liveBpmStatus.candidateBpm.toFixed(0)}`
                        : 'On')
                      : 'Off'}
                </strong>
              </button>
              <button className="transport-btn" aria-pressed={audioReactive} onClick={onToggleAudioReactive}>
                <AudioLines /> Beat sync <strong>{audioReactive ? 'On' : 'Off'}</strong>
              </button>
            </section>
          )}
        </div>
        <input ref={fileRef} type="file" accept="audio/*" className="hidden" aria-label="Load audio file"
          onChange={(e) => { const f = e.target.files?.[0]; if (f) onUploadAudio(f); e.target.value = ''; }} />
        {!focused && (
          <button className="transport-btn" aria-label="Auto-LD" title="Auto-LD runs show cues automatically"
            aria-pressed={autoDirector} onClick={onToggleAutoDirector}><Sparkles /><span>Auto-LD</span></button>
        )}
      </div>
      {buildToolsEligible && (
        <ErrorBoundary label="Build transport tools" fallback={null}>
          <BuildTransportMore captureRecording={captureRecording} />
        </ErrorBoundary>
      )}
      <nav id="transport-tools" className="transport-tools" aria-label="View and production tools">
        <button type="button" className="transport-btn" aria-label="Undo document edit"
          title="Undo document edit (Ctrl/⌘+Z)" disabled={!onUndo} onClick={onUndo}><Undo2 /></button>
        <button type="button" className="transport-btn" aria-label="Redo document edit"
          title="Redo document edit (Ctrl/⌘+Shift+Z)" disabled={!onRedo} onClick={onRedo}><Redo2 /></button>
        <label className="camera-select" title="Camera view (keys 1–7)">
          <Camera />
          <select aria-label="Camera view" value={activeCamera} onChange={(e) => onSelectCamera(e.target.value as CameraPreset)}>
            {CAMERAS.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
          <ChevronDown />
        </label>
        {linkedViews}
        {layerMenu}
        {focused ? (
          <>
            {proAllowed ? (
            <div
              ref={proMenuRef}
              className="pro-tools-wrap"
              onBlur={(e) => {
                if (!proMenuOpen) return;
                const next = e.relatedTarget as Node | null;
                if (next && !proMenuRef.current?.contains(next)) {
                  setProMenuOpen(false);
                }
              }}
            >
              <button
                ref={proButtonRef}
                type="button"
                className={`transport-btn pro-tools-btn${anyProActive ? ' is-pro-active' : ''}`}
                data-testid="pro-tools-toggle"
                aria-label="Pro tools and I/O"
                aria-haspopup="dialog"
                aria-controls="pro-tools-menu"
                aria-expanded={proMenuOpen}
                aria-describedby={preflightLabel ? 'pro-tools-preflight-desc' : undefined}
                title="Pro tools & I/O: Rig builder, DMX, PSN, Show control, Gear & cost, Pre-flight, Measure"
                onClick={() => { setShowsOpen(false); setAudioOpen(false); setProMenuOpen(v => !v); }}
              >
                <Wrench aria-hidden="true" />
                <span>Pro<span className="tool-name-detail"> Tools &amp; I/O</span></span>
                {preflightLabel && (
                  <>
                    <span
                      className="preflight-status-dot"
                      data-preflight-status={preflightStatus}
                      aria-hidden="true"
                    />
                    <span id="pro-tools-preflight-desc" className="sr-only">
                      Pre-flight status: {preflightLabel}
                    </span>
                  </>
                )}
                <ChevronDown aria-hidden="true" className="pro-tools-caret" />
              </button>
              {proMenuOpen && (
                <section
                  id="pro-tools-menu"
                  role="dialog"
                  aria-label="Pro tools and I/O"
                  data-testid="pro-tools-menu"
                  className="audio-popover pro-tools-popover"
                  onKeyDown={(e) => {
                    if (e.key !== 'Tab') return;
                    const focusables = Array.from(
                      e.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled),a[href],input:not(:disabled),select:not(:disabled)'),
                    );
                    if (focusables.length === 0) return;
                    const first = focusables[0];
                    const last = focusables[focusables.length - 1];
                    if (e.shiftKey && document.activeElement === first) {
                      e.preventDefault();
                      last.focus();
                    } else if (!e.shiftKey && document.activeElement === last) {
                      e.preventDefault();
                      first.focus();
                    }
                  }}
                >
                  <div className="pro-tools-header">
                    <strong>Pro Tools &amp; I/O</strong>
                    <span>Stage planning &amp; live console bridges</span>
                  </div>
                  <div className="pro-tools-section">
                    <span className="pro-tools-section-label">Stage &amp; Rigging</span>
                    <div className="pro-tools-grid">
                      <button
                        type="button"
                        className="transport-btn"
                        aria-label="Design stage"
                        onClick={() => { setProMenuOpen(false); onDesignStage(); }}
                      >
                        <DraftingCompass aria-hidden="true" /><span>Design stage</span>
                      </button>
                      <button
                        type="button"
                        className="transport-btn"
                        aria-label="Rig builder"
                        aria-expanded={rigDrawerOpen}
                        onClick={() => { setProMenuOpen(false); onToggleRigDrawer(); }}
                      >
                        <Wrench aria-hidden="true" /><span>Rig builder</span>
                      </button>
                      {onToggleMeasure && (
                        <button
                          type="button"
                          className="transport-btn"
                          data-testid="topbar-measure-toggle"
                          aria-label="Measure overlay"
                          aria-pressed={measureEnabled}
                          title="Live measurements & safety zones (key M)"
                          onClick={() => { setProMenuOpen(false); onToggleMeasure(); }}
                        >
                          <Ruler aria-hidden="true" /><span>Measure</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="transport-btn"
                        aria-label="Auto-LD"
                        aria-pressed={autoDirector}
                        title="Auto-LD runs show cues automatically"
                        onClick={onToggleAutoDirector}
                      >
                        <Sparkles aria-hidden="true" /><span>Auto-LD {autoDirector ? 'On' : 'Off'}</span>
                      </button>
                    </div>
                  </div>
                  <div className="pro-tools-section">
                    <span className="pro-tools-section-label">Lighting I/O &amp; Production</span>
                    <div className="pro-tools-grid">
                      <button
                        type="button"
                        className="transport-btn"
                        aria-label="DMX monitor"
                        aria-expanded={dmxDrawerOpen}
                        onClick={() => { setProMenuOpen(false); onToggleDmxDrawer(); }}
                      >
                        <Radio aria-hidden="true" /><span>DMX monitor</span>
                      </button>
                      {onTogglePsnPanel && (
                        <button
                          type="button"
                          className="transport-btn"
                          aria-label="PosiStageNet tracking"
                          aria-expanded={psnPanelOpen}
                          onClick={() => { setProMenuOpen(false); onTogglePsnPanel(); }}
                        >
                          <LocateFixed aria-hidden="true" /><span>PSN tracking</span>
                        </button>
                      )}
                      <button
                        type="button"
                        className="transport-btn"
                        aria-label="Show control"
                        aria-expanded={showControlOpen}
                        title={`Show control · ${clockMode}`}
                        onClick={() => { setProMenuOpen(false); onToggleShowControl(); }}
                      >
                        <Clock aria-hidden="true" /><span>Show control</span>
                      </button>
                      <button
                        type="button"
                        className="transport-btn"
                        aria-label="Gear, cost and crew"
                        aria-expanded={costModalOpen}
                        title={`Gear, inventory & cost · ${oneNightCostLabel}`}
                        onClick={() => { setProMenuOpen(false); onToggleCostModal(); }}
                      >
                        <DollarSign aria-hidden="true" /><span>Gear &amp; cost</span>
                      </button>
                      {onOpenPreflight && preflightLabel && (
                        <button
                          type="button"
                          className="transport-btn preflight-status-btn pro-tools-wide"
                          data-testid="topbar-preflight-badge"
                          data-preflight-status={preflightStatus}
                          aria-label={`Pre-flight status: ${preflightLabel}`}
                          title={`Pre-flight gate: ${preflightLabel} · Hardware calibration deferred: simulated aim may not match real fixture aim.`}
                          onClick={() => { setProMenuOpen(false); onOpenPreflight(); }}
                        >
                          <ShieldCheck aria-hidden="true" />
                          <span className="preflight-status-dot" aria-hidden="true" />
                          <span>Pre-flight · {preflightLabel}</span>
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="pro-tools-section">
                    <span className="pro-tools-section-label">Viewport &amp; Toolbar</span>
                    <div className="pro-tools-grid">
                      <button
                        type="button"
                        className="transport-btn"
                        aria-label="Cinema mode"
                        title="Cinema mode (H)"
                        onClick={() => { setProMenuOpen(false); onToggleCinemaMode(); }}
                      >
                        <EyeOff aria-hidden="true" /><span>Cinema mode</span>
                      </button>
                      {onChangeUiDensity && (
                        <button
                          type="button"
                          className="transport-btn"
                          data-testid="switch-full-toolbar"
                          onClick={() => { setProMenuOpen(false); onChangeUiDensity('full'); }}
                        >
                          <SlidersHorizontal aria-hidden="true" /><span>Full toolbar</span>
                        </button>
                      )}
                    </div>
                  </div>
                </section>
              )}
            </div>
            ) : (
            <div className="pro-tools-wrap">
              <button
                type="button"
                className="transport-btn"
                data-testid="phone-auto-ld"
                aria-label="Auto-LD"
                title="Auto-LD runs show cues automatically"
                aria-pressed={autoDirector}
                onClick={onToggleAutoDirector}
              >
                <Sparkles aria-hidden="true" /><span>Auto-LD</span>
              </button>
            </div>
            )}
            {captureButton}
            {displaySettings && <DisplaySettingsPopover {...displaySettings} />}
            <button
              type="button"
              className="transport-btn hud-eye-btn"
              data-hud-toggle="true"
              data-hud-state="visible"
              aria-label="Cinema mode"
              title="Hide HUD / Cinema mode (H)"
              onClick={onToggleCinemaMode}
            >
              <EyeOff aria-hidden="true" />
            </button>
            {helpButton}
          </>
        ) : (
          <>
            <button className="transport-btn" aria-label="Rig builder" aria-expanded={rigDrawerOpen} onClick={onToggleRigDrawer}><Wrench /><span>Rig<span className="tool-name-detail"> builder</span></span></button>
            <button className="transport-btn" aria-label="DMX monitor" aria-expanded={dmxDrawerOpen} onClick={onToggleDmxDrawer}><Radio /><span>DMX</span></button>
            {onTogglePsnPanel && <button type="button" className="transport-btn" aria-label="PosiStageNet tracking" aria-expanded={psnPanelOpen}
              onClick={onTogglePsnPanel}><LocateFixed /><span>PSN</span></button>}
            {onToggleMeasure && (
              <button
                type="button"
                className="transport-btn"
                data-testid="topbar-measure-toggle"
                aria-label="Measure overlay"
                aria-pressed={measureEnabled}
                title="Live measurements & safety zones (key M)"
                onClick={onToggleMeasure}
              >
                <Ruler /><span className="tool-name-detail">Measure</span>
              </button>
            )}
            {onOpenPreflight && preflightLabel && (
              <button
                type="button"
                className="transport-btn preflight-status-btn"
                data-testid="topbar-preflight-badge"
                data-preflight-status={preflightStatus}
                aria-label={`Pre-flight status: ${preflightLabel}`}
                title={`Pre-flight gate: ${preflightLabel} · Hardware calibration deferred: simulated aim may not match real fixture aim.`}
                onClick={onOpenPreflight}
              >
                <ShieldCheck />
                <span className="preflight-status-dot" aria-hidden="true" />
                <span className="tool-name-detail">{preflightLabel}</span>
              </button>
            )}
            <button className="transport-btn" aria-label="Gear, cost and crew" aria-expanded={costModalOpen} title={`Gear, inventory & cost · ${oneNightCostLabel}`} onClick={onToggleCostModal}><DollarSign /><span>Gear<span className="tool-name-detail"> &amp; cost</span></span></button>
            <button className="transport-btn" aria-label="Show control" aria-expanded={showControlOpen} title={`Show control · ${clockMode}`} onClick={onToggleShowControl}><Clock /><span>Sync</span></button>
            {captureButton}
            {displaySettings && <DisplaySettingsPopover {...displaySettings} />}
            <button
              type="button"
              className="transport-btn hud-eye-btn"
              data-hud-toggle="true"
              data-hud-state="visible"
              aria-label="Cinema mode"
              title="Hide HUD / Cinema mode (H)"
              onClick={onToggleCinemaMode}
            >
              <EyeOff aria-hidden="true" />
            </button>
            {helpButton}
          </>
        )}
      </nav>
    </header>
  );
};
