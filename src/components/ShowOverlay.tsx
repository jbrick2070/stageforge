import { useEffect, useRef, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Focus, Gamepad2, Glasses, Keyboard, X } from 'lucide-react';
import { useLive, type LiveStore } from '../state/liveTelemetry';
import type { ControllerConnection, ControllerFamily } from '../input/useShowGamepad';
import type { AudioMetrics } from '../types/show';
import { DETROIT_CONCERT_ACTS, getConcertAct } from '../data/concertSetlist';

export interface ConcertNavProps {
  activeActIndex: number;
  loading: boolean;
  canLeave: boolean;
  leaveDisabled?: boolean;
  vrBaseUrl: string;
  onSelectAct: (index: number) => void;
  onLeaveConcert: () => void;
  onMakeMyVersion?: (index: number) => void;
}

export interface StudioNavHintProps {
  onFitStage: () => void;
  onOpenShortcuts: () => void;
  onDismiss: () => void;
}

interface Props {
  audioStore: LiveStore<AudioMetrics>;
  controller: ControllerConnection;
  cinema: boolean;
  showControllerGuide?: boolean;
  concertNav?: ConcertNavProps;
  navHint?: StudioNavHintProps;
}

// Labels follow standard Gamepad API positions 0–10.
const buttonNames = {
  Xbox: ['A', 'B', 'X', 'Y', 'LB', 'RB', 'LT', 'RT', 'View', 'Menu', 'L3'],
  PlayStation: ['✕', '○', '□', '△', 'L1', 'R1', 'L2', 'R2', 'Create / Share', 'Options', 'L3'],
  Switch: ['B', 'A', 'Y', 'X', 'L', 'R', 'ZL', 'ZR', '−', '+', 'L-stick press'],
};
const playStationFaceNames = ['Cross', 'Circle', 'Square', 'Triangle'];
const preferenceKey = 'stageforge.controllerButtonNames';

function savedFamily(): ControllerFamily {
  try {
    const saved = localStorage.getItem(preferenceKey);
    if (saved === 'PlayStation' || saved === 'Switch') return saved;
  } catch {
    // The guide still works when storage is unavailable.
  }
  return 'Xbox';
}

function isAppleMobile() {
  return /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
}

export function ShowOverlay({ audioStore, controller, cinema, showControllerGuide = true, concertNav, navHint }: Props) {
  const [preferredFamily, setPreferredFamily] = useState(savedFamily);
  const [actsOpen, setActsOpen] = useState(false);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [actPulse, setActPulse] = useState(false);
  const prevActRef = useRef<number | null>(concertNav ? concertNav.activeActIndex : null);
  const concertDockRef = useRef<HTMLDivElement>(null);
  const actsTriggerRef = useRef<HTMLButtonElement>(null);
  const hideActsBtnRef = useRef<HTMLButtonElement>(null);
  const keepWatchingRef = useRef<HTMLButtonElement>(null);

  const family = controller.family ?? preferredFamily;
  const names = buttonNames[family];
  const face = (index: number) => family === 'PlayStation'
    ? <span role="img" aria-label={playStationFaceNames[index]}>{names[index]}</span>
    : names[index];
  const demo = useLive(audioStore).demo;
  const menu = useRef<HTMLDetailsElement>(null);

  // Close sheet & pulse dock gently when the active act changes; reset when leaving concert or entering cinema.
  useEffect(() => {
    if (!concertNav || cinema) {
      setActsOpen(false);
      setConfirmLeave(false);
      setActPulse(false);
      prevActRef.current = concertNav ? concertNav.activeActIndex : null;
      return;
    }
    if (prevActRef.current !== null && prevActRef.current !== concertNav.activeActIndex) {
      setActsOpen(false);
      setConfirmLeave(false);
      setActPulse(true);
      const id = window.setTimeout(() => setActPulse(false), 650);
      prevActRef.current = concertNav.activeActIndex;
      return () => window.clearTimeout(id);
    }
    prevActRef.current = concertNav.activeActIndex;
  }, [concertNav?.activeActIndex, Boolean(concertNav), cinema]);

  // Move focus cleanly into the acts dialog on open and onto safe "Keep watching" when confirming leave.
  useEffect(() => {
    if (actsOpen && !confirmLeave) {
      hideActsBtnRef.current?.focus();
    }
  }, [actsOpen, confirmLeave]);

  useEffect(() => {
    if (confirmLeave) {
      keepWatchingRef.current?.focus();
    }
  }, [confirmLeave]);

  useEffect(() => {
    const outside = (e: PointerEvent) => {
      if (menu.current?.open && e.target instanceof Node && !menu.current.contains(e.target)) {
        menu.current.open = false;
      }
      if (actsOpen && e.target instanceof Node && !concertDockRef.current?.contains(e.target)) {
        setActsOpen(false);
        setConfirmLeave(false);
      }
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (actsOpen) {
        e.preventDefault();
        e.stopPropagation();
        setActsOpen(false);
        setConfirmLeave(false);
        actsTriggerRef.current?.focus();
        return;
      }
      if (menu.current?.open) {
        menu.current.open = false;
        menu.current.querySelector('summary')?.focus();
      }
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [actsOpen]);

  const activeAct = concertNav ? getConcertAct(concertNav.activeActIndex) : null;
  const showConcertDock = Boolean(concertNav && activeAct && !cinema);

  return <div className="stage-show-hud">
    {!cinema && navHint && (
      <div
        className="studio-nav-hint"
        role="region"
        aria-label="3D navigation shortcuts"
        data-testid="studio-nav-hint"
      >
        <span className="studio-nav-hint-text">
          WASD move · Q down · E up · Drag orbit · Right-drag pan
        </span>
        <button
          type="button"
          className="studio-nav-hint-btn"
          data-testid="studio-fit-stage-btn"
          title="Fit stage or frame selection (Shift+F)"
          onClick={navHint.onFitStage}
        >
          <Focus size={12} aria-hidden="true" />
          <span>Fit stage</span>
        </button>
        <button
          type="button"
          className="studio-nav-hint-btn"
          data-testid="studio-shortcuts-btn"
          title="Keyboard & 3D navigation shortcuts (?)"
          onClick={navHint.onOpenShortcuts}
        >
          <Keyboard size={12} aria-hidden="true" />
          <span>? Keys</span>
        </button>
        <button
          type="button"
          className="studio-nav-hint-close"
          aria-label="Dismiss navigation hint"
          title="Dismiss hint"
          onClick={navHint.onDismiss}
        >
          <X size={12} aria-hidden="true" />
        </button>
      </div>
    )}
    {showConcertDock && concertNav && activeAct && (
      <div
        ref={concertDockRef}
        data-testid="studio-concert-bar"
        data-open={actsOpen ? 'true' : 'false'}
        data-pulse={actPulse ? 'true' : undefined}
        role="region"
        aria-label="Detroit 7-Act Concert playback"
        className={`concert-dock${demo ? ' has-progress' : ''}`}
      >
        <span className="sr-only" aria-live="polite">
          {concertNav.loading
            ? `Loading Act ${activeAct.actNumber} of ${DETROIT_CONCERT_ACTS.length}`
            : `Act ${activeAct.actNumber} of ${DETROIT_CONCERT_ACTS.length}: ${activeAct.title} at ${activeAct.venueLabel}`}
        </span>
        {actsOpen && (
          <div
            id="concert-acts-sheet"
            role="dialog"
            aria-label="Detroit 7-Act Concert acts"
            className="concert-dock-sheet"
          >
            <div className="concert-dock-sheet-header">
              <strong>Detroit · 7-Act Concert</strong>
              <button
                ref={hideActsBtnRef}
                type="button"
                className="concert-dock-hide-btn"
                aria-label="Hide acts"
                onClick={() => {
                  setActsOpen(false);
                  setConfirmLeave(false);
                  actsTriggerRef.current?.focus();
                }}
              >
                <ChevronDown size={14} aria-hidden="true" />
                <span>Hide acts</span>
              </button>
            </div>
            <div className="concert-dock-acts-grid" role="group" aria-label="Jump to Detroit concert act">
              {DETROIT_CONCERT_ACTS.map((act, idx) => {
                const current = idx === concertNav.activeActIndex;
                return (
                  <button
                    key={act.id}
                    type="button"
                    className={`concert-dock-act-tile${current ? ' is-active' : ''}`}
                    aria-pressed={current}
                    disabled={concertNav.loading}
                    onClick={() => {
                      setActsOpen(false);
                      setConfirmLeave(false);
                      actsTriggerRef.current?.focus();
                      concertNav.onSelectAct(idx);
                    }}
                  >
                    <span className="concert-dock-act-num">Act {act.actNumber}</span>
                    <span className="concert-dock-act-title">{act.title}</span>
                    <span className="concert-dock-act-venue">{act.venueLabel}</span>
                  </button>
                );
              })}
            </div>
            <div className="concert-dock-sheet-footer">
              {!confirmLeave ? (
                <>
                  {concertNav.onMakeMyVersion && (
                    <button
                      type="button"
                      data-testid="concert-make-my-version"
                      className="concert-dock-leave-trigger"
                      disabled={concertNav.loading || concertNav.leaveDisabled}
                      onClick={() => {
                        setActsOpen(false);
                        concertNav.onMakeMyVersion?.(concertNav.activeActIndex);
                      }}
                    >
                      Make my version
                    </button>
                  )}
                  <a
                    href={`${concertNav.vrBaseUrl}xr-show.html?concert=detroit&act=${activeAct.actNumber}`}
                    className="concert-dock-vr-sheet-link"
                  >
                    <Glasses size={14} aria-hidden="true" />
                    <span>Watch Act {activeAct.actNumber} in 360° VR →</span>
                  </a>
                  {concertNav.canLeave && (
                    <button
                      type="button"
                      className="concert-dock-leave-trigger"
                      aria-label="Leave Detroit concert"
                      disabled={concertNav.loading || concertNav.leaveDisabled}
                      title={concertNav.leaveDisabled ? 'Stop the active take or close Stage Designer first' : undefined}
                      onClick={() => setConfirmLeave(true)}
                    >
                      Leave concert…
                    </button>
                  )}
                </>
              ) : (
                <div className="concert-dock-leave-confirm" role="group" aria-label="Confirm leaving Detroit concert">
                  <span>Stop the show and return to Signal Tower?</span>
                  <div className="concert-dock-leave-actions">
                    <button
                      ref={keepWatchingRef}
                      type="button"
                      className="concert-dock-keep-btn"
                      onClick={() => setConfirmLeave(false)}
                    >
                      Keep watching
                    </button>
                    <button
                      type="button"
                      className="concert-dock-confirm-leave-btn"
                      aria-label="Confirm leave Detroit concert"
                      disabled={concertNav.loading}
                      onClick={() => {
                        setActsOpen(false);
                        setConfirmLeave(false);
                        concertNav.onLeaveConcert();
                      }}
                    >
                      Leave concert
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
        <div className="concert-dock-bar">
          <button
            type="button"
            className="concert-dock-step"
            aria-label="Previous act"
            title="Previous act"
            disabled={concertNav.loading || concertNav.activeActIndex <= 0}
            onClick={() => concertNav.onSelectAct(concertNav.activeActIndex - 1)}
          >
            <ChevronLeft size={16} aria-hidden="true" />
          </button>
          <button
            ref={actsTriggerRef}
            type="button"
            className="concert-dock-trigger"
            aria-expanded={actsOpen}
            aria-controls={actsOpen ? 'concert-acts-sheet' : undefined}
            title={actsOpen ? 'Hide Detroit acts' : 'Choose Detroit act'}
            onClick={() => {
              const next = !actsOpen;
              if (next && menu.current?.open) menu.current.open = false;
              setActsOpen(next);
              if (!next) setConfirmLeave(false);
            }}
          >
            <strong className="concert-dock-badge">
              {concertNav.loading ? `Loading Act ${activeAct.actNumber}…` : `Act ${activeAct.actNumber}/${DETROIT_CONCERT_ACTS.length}`}
            </strong>
            {!concertNav.loading && (
              <span className="concert-dock-meta">
                {activeAct.title} · {activeAct.venueLabel}
              </span>
            )}
            {actsOpen ? <ChevronDown size={14} className="concert-dock-caret" aria-hidden="true" /> : <ChevronUp size={14} className="concert-dock-caret" aria-hidden="true" />}
          </button>
          <a
            href={`${concertNav.vrBaseUrl}xr-show.html?concert=detroit&act=${activeAct.actNumber}`}
            className="concert-dock-vr-chip"
            title={`Watch Act ${activeAct.actNumber} in 360° VR`}
          >
            360° VR
          </a>
          <button
            type="button"
            className="concert-dock-step"
            aria-label="Next act"
            title="Next act"
            disabled={concertNav.loading || concertNav.activeActIndex >= DETROIT_CONCERT_ACTS.length - 1}
            onClick={() => concertNav.onSelectAct(concertNav.activeActIndex + 1)}
          >
            <ChevronRight size={16} aria-hidden="true" />
          </button>
        </div>
      </div>
    )}
    {demo && <div className="demo-progress" data-section={demo.sectionId} data-section-index={demo.sectionIndex} data-bar={demo.bar + 1} data-finished={demo.finished} data-before-downbeat={demo.beforeDownbeat ? 'true' : undefined}>
      <div><strong>{demo.beforeDownbeat ? 'Count-in' : demo.finished ? 'Show complete' : demo.label}</strong>
        <span>Bar {demo.bar + 1} / {demo.totalBars}</span></div>
      <progress aria-label="Demo performance" value={demo.step} max={demo.totalSteps} />
    </div>}
    {!cinema && showControllerGuide && <details ref={menu} className="controller-guide" onToggle={() => {
      if (menu.current?.open && actsOpen) {
        setActsOpen(false);
        setConfirmLeave(false);
      }
    }}>
      <summary aria-label="Game controller guide" title="Game controller guide" data-connected={controller.status === 'connected'}>
        <Gamepad2 size={16} /> <span>Controller</span>
      </summary>
      <div className="controller-card">
        <strong>Game controller</strong>
        <p>{controller.status === 'connected' ? `Connected: ${family} controller` :
          controller.status === 'unsupported' ? 'Controller input is unavailable in this browser.' :
          <>Works with Xbox, PlayStation, Switch Pro and most Bluetooth controllers. Pair it or plug it in,
            then press any button with this page open.
            {isAppleMobile() && ' On iPhone and iPad, pair it in Settings → Bluetooth.'}</>}</p>
        {controller.status !== 'connected' && <label className="controller-names">
          Button names
          <select value={preferredFamily} onChange={event => {
            const next = event.currentTarget.value as ControllerFamily;
            setPreferredFamily(next);
            try {
              localStorage.setItem(preferenceKey, next);
            } catch {
              // Keep the selection for this page even when storage is unavailable.
            }
          }}>
            {Object.keys(buttonNames).map(name => <option key={name}>{name}</option>)}
          </select>
        </label>}
        <dl>
          <dt>{face(0)}</dt><dd>Play / pause</dd>
          <dt>D-pad ← / →</dt><dd>Previous / next cue</dd>
          <dt>D-pad ↑ / ↓</dt><dd>Master dimmer ±5%</dd>
          <dt>{names[4]} / {names[5]}</dt><dd>Previous / next camera</dd>
          <dt>Right stick</dt><dd>Orbit camera</dd>
          <dt>{face(1)} / {face(2)} / {face(3)}</dt><dd>Hold blinders / laser / CO₂</dd>
          <dt>{names[6]} / {names[7]}</dt><dd>Hold smoke / strobe</dd>
          <dt>{names[10]} (hold)</dt><dd>Toggle Beat sync</dd>
          <dt>{names[8]} / {names[9]}</dt><dd>Auto-LD / cinema</dd>
        </dl>
      </div>
    </details>}
  </div>;
}
