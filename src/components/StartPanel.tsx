import React, { useEffect, useRef, useState } from 'react';
import {
  BookOpen,
  Clock,
  DraftingCompass,
  FilePlus2,
  FolderOpen,
  Glasses,
  Import,
  Play,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { formatDprLabel, useViewportResolution } from '../hooks/useViewportResolution';
import type { RigConfig, ShowState } from '../types/show';
import './StartPanel.css';

export interface StartPanelSongStarter {
  buildClub: () => {
    rig: RigConfig;
    look: Partial<ShowState>;
    haze: number;
    led: Partial<ShowState['led']>;
  };
  checkUntouched: (
    pristinePreset: boolean,
    fileDirty: boolean,
    concertEdited: boolean,
    concertActIndex: number | null,
    hasDeskSnapshot: boolean,
    localDesignMode: 'attached' | 'document' | 'preset',
    hasCrowd: boolean,
    hasCableBook: boolean,
  ) => boolean;
}

export interface StartPanelRecentFile {
  id: string;
  displayName: string;
  title: string;
  kind: string;
  updatedAt: number;
}

export interface StartPanelProps {
  fixtureCount: number;
  laserCount: number;
  canPlayDemo: boolean;
  canPlayDetroit?: boolean;
  isDesktop: boolean;
  recentFiles: readonly StartPanelRecentFile[];
  initialDontShowOnStartup: boolean;
  onChangeDontShowOnStartup: (dontShow: boolean) => void;
  onWatchDetroit: () => void;
  onPlaySignalTower: () => void;
  onBuildStage?: () => void;
  onUseMySong?: (file: File, starter?: StartPanelSongStarter) => void;
  onEmptyStage?: (rig: RigConfig, look: Partial<ShowState>, haze: number) => void;
  onNewShow: () => void;
  onOpenShow: (file?: File) => Promise<void> | void;
  onImportMvr: (file?: File) => Promise<void> | void;
  onOpenRecent: (recentId: string) => Promise<void> | void;
  onClearRecent: () => Promise<void> | void;
  onOpenHelp: () => void;
  onOpenLdiBoard: () => void;
  onEnterStage: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], input:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

function formatKindBadge(kind: string): string {
  if (kind === 'sfshow') return '.sfshow';
  if (kind === 'template') return 'template';
  if (kind === 'bundle') return '.zip';
  if (kind === 'mvr') return '.mvr';
  if (kind === 'loose-json') return 'loose';
  if (kind === 'rig-json') return 'rig';
  return 'show';
}

export const StartPanel: React.FC<StartPanelProps> = ({
  fixtureCount,
  laserCount,
  canPlayDemo,
  canPlayDetroit = false,
  isDesktop,
  recentFiles,
  initialDontShowOnStartup,
  onChangeDontShowOnStartup,
  onWatchDetroit,
  onPlaySignalTower,
  onBuildStage,
  onUseMySong,
  onEmptyStage,
  onNewShow,
  onOpenShow,
  onImportMvr,
  onOpenRecent,
  onClearRecent,
  onOpenHelp,
  onOpenLdiBoard,
  onEnterStage,
}) => {
  const res = useViewportResolution();
  const dialogRef = useRef<HTMLDivElement>(null);
  const primaryBtnRef = useRef<HTMLButtonElement>(null);
  const openInputRef = useRef<HTMLInputElement>(null);
  const mvrInputRef = useRef<HTMLInputElement>(null);
  const songInputRef = useRef<HTMLInputElement>(null);
  const onEnterRef = useRef(onEnterStage);
  onEnterRef.current = onEnterStage;
  const [dontShow, setDontShow] = useState(initialDontShowOnStartup);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const mountedRef = useRef(true);
  const starterRef = useRef<StartPanelSongStarter | null>(null);

  useEffect(() => {
    if (!onUseMySong) return;
    let alive = true;
    void import('../data/easyBuild')
      .then((m) => {
        if (!alive) return;
        starterRef.current = {
          buildClub: () => ({
            rig: m.buildRigFromRecipe(m.EASY_KITS.club),
            look: m.easyLookPatch(m.EASY_KITS.club),
            haze: m.EASY_KITS.club.haze,
            led: m.easyNamePatch(m.EASY_KITS.club.name),
          }),
          checkUntouched: (
            pristinePreset,
            fileDirty,
            concertEdited,
            concertActIndex,
            hasDeskSnapshot,
            localDesignMode,
            hasCrowd,
            hasCableBook,
          ) => m.isUntouchedVisit({
            pristinePreset,
            fileDirty,
            concertEdited,
            concertActIndex,
            hasDeskSnapshot,
            localDesignMode,
            hasCrowd,
            hasCableBook,
          }),
        };
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [Boolean(onUseMySong)]);

  useEffect(() => {
    mountedRef.current = true;
    const prevActive = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    primaryBtnRef.current?.focus({ preventScroll: true });
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onEnterRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const nodes = Array.from(dialogRef.current.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
          (el) => el.getClientRects().length > 0,
        );
        if (!nodes.length) return;
        const first = nodes[0];
        const last = nodes[nodes.length - 1];
        const active = document.activeElement as HTMLElement | null;
        if (e.shiftKey) {
          if (!active || active === first || !dialogRef.current.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (!active || active === last || !dialogRef.current.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('keydown', onKeyDown, true);
      if (prevActive && prevActive.isConnected && prevActive.getClientRects().length > 0) {
        prevActive.focus();
      }
    };
  }, []);

  const runAsync = async (fn: () => Promise<void> | void) => {
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      if (mountedRef.current) {
        setError(err instanceof Error ? err.message : 'Could not complete that action.');
      }
    } finally {
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <div
      className="ldi-splash-backdrop start-panel-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) onEnterStage();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="start-panel-title"
        data-testid="start-panel"
        className="start-panel-modal"
      >
        <div className="start-panel-content">
          <div className="start-panel-topbar">
            <div className="start-panel-brand">
              <span className="start-panel-kicker">STAGEFORGE 3D STUDIO</span>
              <h2 id="start-panel-title">Start a Show</h2>
            </div>
            <button
              type="button"
              className="ldi-skip-btn"
              aria-label="Enter live stage"
              disabled={busy}
              onClick={onEnterStage}
            >
              <X size={15} aria-hidden="true" />
              <span>Close</span>
            </button>
          </div>

          <p className="start-panel-subtitle">
            Watch a live show, build your own stage, or light up your own song.
          </p>

          {/* Featured Three Picture Cards */}
          <div className="start-pic-grid" role="group" aria-label="Featured ways to start">
            {canPlayDetroit && (
              <button
                type="button"
                className="start-pic-card"
                data-testid="start-watch-detroit"
                disabled={busy}
                onClick={onWatchDetroit}
              >
                <img
                  src={`${import.meta.env.BASE_URL}kits/detroit.webp`}
                  alt=""
                  width={480}
                  height={270}
                  className="start-pic-img"
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                />
                <div className="start-pic-body">
                  <strong>Watch a show</strong>
                  <small>Detroit: seven acts with lights, lasers and a crowd.</small>
                </div>
              </button>
            )}
            {onBuildStage && (
              <button
                ref={!canPlayDetroit ? primaryBtnRef : undefined}
                type="button"
                className={`start-pic-card${!canPlayDetroit ? ' is-primary-card' : ''}`}
                data-testid="start-easy-build"
                disabled={busy}
                onClick={onBuildStage}
              >
                <img
                  src={`${import.meta.env.BASE_URL}kits/club.webp`}
                  alt=""
                  width={480}
                  height={270}
                  className="start-pic-img"
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                />
                <div className="start-pic-body">
                  <strong>Make your stage</strong>
                  <small>Pick one, then change what you like.</small>
                </div>
              </button>
            )}
            {onUseMySong && (
              <button
                type="button"
                className="start-pic-card"
                data-testid="start-use-song"
                disabled={busy}
                onClick={() => songInputRef.current?.click()}
              >
                <img
                  src={`${import.meta.env.BASE_URL}kits/laser-dome.webp`}
                  alt=""
                  width={480}
                  height={270}
                  className="start-pic-img"
                  onError={(e) => { e.currentTarget.style.display = 'none'; }}
                />
                <div className="start-pic-body">
                  <strong>Use your song</strong>
                  <small>Lights follow the music from your own file.</small>
                </div>
              </button>
            )}
          </div>

          <div className="start-open-row">
            <button
              ref={!canPlayDetroit && !onBuildStage ? primaryBtnRef : undefined}
              type="button"
              className={`start-open-btn${!canPlayDetroit && !onBuildStage ? ' ldi-btn is-vegas-primary' : ''}`}
              data-testid="start-open-show"
              disabled={busy}
              onClick={() => {
                if (isDesktop) {
                  void runAsync(() => onOpenShow());
                } else {
                  openInputRef.current?.click();
                }
              }}
            >
              <FolderOpen size={16} aria-hidden="true" />
              <span>Open Show…</span>
              <small>.sfshow, .zip, .json</small>
            </button>
          </div>

          <details className="start-more" data-testid="start-more" open={!canPlayDetroit}>
            <summary data-testid="start-more-toggle">More</summary>
            <div className="start-panel-actions-grid" role="group" aria-label="More start options">
              <button
                type="button"
                className="start-action-tile"
                data-testid="start-play-signal-tower"
                disabled={busy || !canPlayDemo}
                onClick={canPlayDemo ? onPlaySignalTower : onEnterStage}
              >
                <Sparkles size={18} aria-hidden="true" />
                <span>Play Signal Tower</span>
                <small>Synchronized lighting, volumetric lasers &amp; arena demo track</small>
              </button>
              <button
                type="button"
                className="start-action-tile"
                data-testid="start-new-show"
                disabled={busy}
                onClick={onNewShow}
              >
                <FilePlus2 size={18} aria-hidden="true" />
                <span>Start with Signal Tower</span>
                <small>The big demo arena, cues ready</small>
              </button>
              {onEmptyStage && (
                <button
                  type="button"
                  className="start-action-tile"
                  data-testid="start-empty-stage"
                  disabled={busy}
                  onClick={() => {
                    void runAsync(async () => {
                      const { EASY_KITS, buildRigFromRecipe, easyLookPatch } = await import('../data/easyBuild');
                      const kit = EASY_KITS.empty;
                      onEmptyStage(buildRigFromRecipe(kit), easyLookPatch(kit), kit.haze);
                    });
                  }}
                >
                  <DraftingCompass size={18} aria-hidden="true" />
                  <span>Empty stage</span>
                  <small>A bare stage to fill yourself</small>
                </button>
              )}
              <button
                type="button"
                className="start-action-tile"
                data-testid="start-import-mvr"
                disabled={busy}
                onClick={() => {
                  if (isDesktop) {
                    void runAsync(() => onImportMvr());
                  } else {
                    mvrInputRef.current?.click();
                  }
                }}
              >
                <Import size={18} aria-hidden="true" />
                <span>Import MVR…</span>
                <small>DIN SPEC 15801 .mvr</small>
              </button>
              <a
                className="start-action-tile is-xr"
                href={`${import.meta.env.BASE_URL}xr-show.html`}
              >
                <Glasses size={18} aria-hidden="true" />
                <span>One-Tap XR Show</span>
                <small>360° VR / Cinema</small>
              </a>
            </div>
            <p className="start-panel-dmx-note">
              Physical DMX/laser outputs default OFF on every launch.
            </p>
            <div className="ldi-telemetry-strip">
              <span>Rig ready: <strong>{fixtureCount} fixtures</strong> (incl. {laserCount} lasers)</span>
              <span aria-hidden="true">·</span>
              <span data-testid="splash-resolution-indicator">
                UI: <strong>{res.width}×{res.height}</strong> ({res.renderWidth}×{res.renderHeight} @ {formatDprLabel(res.dpr)})
              </span>
            </div>
          </details>

          {onUseMySong && (
            <input
              ref={songInputRef}
              type="file"
              hidden
              accept="audio/*"
              data-testid="start-use-song-input"
              aria-label="Choose a song from Start Panel"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                const looksAudio = file.type.startsWith('audio/')
                  || /\.(mp3|m4a|ogg|wav|aac|flac|opus|webm)$/i.test(file.name);
                onUseMySong(file, looksAudio ? starterRef.current ?? undefined : undefined);
              }}
            />
          )}

          {!isDesktop && (
            <>
              <input
                ref={openInputRef}
                type="file"
                hidden
                accept=".sfshow,.json,.zip,.mvr,application/json,application/zip"
                aria-label="Open show from Start Panel"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void runAsync(() => onOpenShow(file));
                }}
              />
              <input
                ref={mvrInputRef}
                type="file"
                hidden
                accept=".mvr"
                aria-label="Import MVR from Start Panel"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void runAsync(() => onImportMvr(file));
                }}
              />
            </>
          )}

          {/* Desktop Recent Shows (opaque IDs only — main process owns file paths) */}
          {(isDesktop || recentFiles.length > 0) && (
            <section className="start-recent-section" aria-label="Recent shows">
              <div className="start-recent-head">
                <h3>
                  <Clock size={14} aria-hidden="true" />
                  <span>Recent Shows</span>
                </h3>
                {recentFiles.length > 0 && (
                  <button
                    type="button"
                    className="start-recent-clear"
                    disabled={busy}
                    onClick={() => void runAsync(() => onClearRecent())}
                  >
                    <Trash2 size={12} aria-hidden="true" />
                    <span>Clear</span>
                  </button>
                )}
              </div>
              {recentFiles.length > 0 ? (
                <ul className="start-recent-list">
                  {recentFiles.slice(0, 6).map((item) => (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="start-recent-item"
                        disabled={busy}
                        onClick={() => void runAsync(() => onOpenRecent(item.id))}
                      >
                        <span className="start-recent-title">{item.title || item.displayName}</span>
                        <span className="start-recent-file">{item.displayName}</span>
                        <span className="start-recent-kind">{formatKindBadge(item.kind)}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="start-recent-empty">
                  Shows you open or save as <code>.sfshow</code> appear here for one-click reopen.
                </p>
              )}
            </section>
          )}

          {error && <p className="start-panel-error" role="alert">{error}</p>}

          <footer className="start-panel-footer">
            <label className="start-panel-checkbox">
              <input
                type="checkbox"
                checked={dontShow}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setDontShow(checked);
                  onChangeDontShowOnStartup(checked);
                }}
              />
              <span>Don&apos;t show on startup</span>
            </label>
            <div className="start-panel-footer-actions">
              <button
                type="button"
                className="start-footer-link"
                disabled={busy}
                onClick={onOpenHelp}
              >
                <BookOpen size={14} aria-hidden="true" />
                <span>Interactive Guide</span>
              </button>
              <button
                type="button"
                className="start-footer-link"
                disabled={busy}
                onClick={onOpenLdiBoard}
              >
                <span>LDI Vegas Board</span>
              </button>
              {canPlayDetroit && (
                <button
                  ref={primaryBtnRef}
                  type="button"
                  className="ldi-btn is-vegas-primary start-enter-btn"
                  data-testid="start-main-door"
                  disabled={busy}
                  onClick={onWatchDetroit}
                >
                  <Play size={14} aria-hidden="true" />
                  <span>Start the show</span>
                </button>
              )}
            </div>
          </footer>
        </div>
      </div>
    </div>
  );
};
