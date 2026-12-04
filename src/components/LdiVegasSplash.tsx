import React, { useEffect, useRef } from 'react';
import { BookOpen, CheckCircle2, Glasses, Play, Sparkles, X, Zap } from 'lucide-react';
import { SHIPPED_SPRINTS, UPCOMING_SPRINTS, XR_HEADLINER_TEASER } from '../data/sprintBoard';
import { formatDprLabel, useViewportResolution } from '../hooks/useViewportResolution';

export interface LdiVegasSplashProps {
  fixtureCount: number;
  laserCount: number;
  canPlayDemo: boolean;
  onPlayDemo: () => void;
  onOpenHelp: () => void;
  onEnterStage: () => void;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

export const LdiVegasSplash: React.FC<LdiVegasSplashProps> = ({
  fixtureCount,
  laserCount,
  canPlayDemo,
  onPlayDemo,
  onOpenHelp,
  onEnterStage,
}) => {
  const res = useViewportResolution();
  const dialogRef = useRef<HTMLDivElement>(null);
  const primaryBtnRef = useRef<HTMLButtonElement>(null);
  const onEnterRef = useRef(onEnterStage);
  onEnterRef.current = onEnterStage;

  const backdropSrc = `${import.meta.env.BASE_URL}ldi-vegas-backdrop.webp`;

  useEffect(() => {
    primaryBtnRef.current?.focus();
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
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, []);

  return (
    <div
      className="ldi-splash-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onEnterStage();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="ldi-splash-title"
        className="ldi-splash-modal"
      >
        {/* Las Vegas LDI Conference Arena Big-Screen Artwork */}
        <img
          src={backdropSrc}
          alt=""
          aria-hidden="true"
          className="ldi-splash-bg"
        />
        <div className="ldi-splash-scrim" aria-hidden="true" />

        <div className="ldi-splash-content">
          <div className="ldi-splash-topbar">
            <div className="ldi-vegas-pills">
              <span className="ldi-vegas-sign">✦ WELCOME TO FABULOUS LDI LAS VEGAS ✦</span>
              <span className="ldi-live-chip">
                <span className="ldi-live-dot" aria-hidden="true" />
                DEEP QA UNDERWAY · XR HEADLINER LIVE
              </span>
            </div>
            <button
              type="button"
              className="ldi-skip-btn"
              aria-label="Skip intro to stage"
              onClick={onEnterStage}
            >
              <X size={15} aria-hidden="true" />
              <span>Skip</span>
            </button>
          </div>

          {/* Center Big-Screen Virtual Sprint Board */}
          <div className="ldi-bigscreen-frame">
            <header className="ldi-marquee-head">
              <p className="ldi-kicker">LDI LAS VEGAS · XR / VR HEADLINER PREVIEW</p>
              <h2 id="ldi-splash-title">
                STAGEFORGE <span>3D</span>
              </h2>
              <p className="ldi-manifesto">
                Production-grade open-source 3D lighting, rigging, and real-time spatial simulation —
                with <em>ongoing deep QA across DMX, GDTF, MVR, and rigging</em>. Launch the LDI headliner
                to experience Signal Tower in a one-tap WebXR or fullscreen cinema show.
              </p>
            </header>

            <section className="ldi-xr-headliner" aria-label="LDI XR headliner preview">
              <div className="ldi-xr-headliner-badges">
                <span className="ldi-xr-badge">
                  <Glasses size={13} aria-hidden="true" />
                  <span>{XR_HEADLINER_TEASER.badge}</span>
                </span>
                <span className="ldi-xr-pill">{XR_HEADLINER_TEASER.pill}</span>
              </div>
              <h3 className="ldi-xr-headliner-title">{XR_HEADLINER_TEASER.title}</h3>
              <p className="ldi-xr-headliner-copy">{XR_HEADLINER_TEASER.summary}</p>
              <a className="ldi-xr-launch" href={`${import.meta.env.BASE_URL}xr-show.html`}>
                <Play size={14} aria-hidden="true" />
                Launch One-Tap XR Show
              </a>
            </section>

            <div className="ldi-board-grid">
              <section className="ldi-board-col is-shipped" aria-label="Shipped capabilities live now">
                <h3>
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>LIVE RIGHT NOW · VERIFIED FOUNDATION</span>
                </h3>
                <ul>
                  {SHIPPED_SPRINTS.map((item) => (
                    <li key={item.id} className={item.hot ? 'is-hot' : undefined}>
                      <span className="ldi-card-id">{item.id}</span>
                      <span className="ldi-card-title">{item.title}</span>
                    </li>
                  ))}
                </ul>
              </section>

              <section className="ldi-board-col is-next" aria-label="Upcoming engineering roadmap">
                <h3>
                  <Zap size={14} aria-hidden="true" />
                  <span>ENGINEERING GATES &amp; POST-XR BONUS ROUNDS</span>
                </h3>
                <ul>
                  {UPCOMING_SPRINTS.map((item) => {
                    const tierClass = item.tier ? `is-${item.tier}` : undefined;
                    return (
                      <li key={item.id} className={tierClass}>
                        <span className={`ldi-card-id is-next${tierClass ? ` ${tierClass}` : ''}`}>{item.id}</span>
                        <span className="ldi-card-title">{item.title}</span>
                        <span className={`ldi-card-status${tierClass ? ` ${tierClass}` : ''}`}>{item.status}</span>
                      </li>
                    );
                  })}
                </ul>
              </section>
            </div>

            <div className="ldi-telemetry-strip">
              <span>Rig ready: <strong>{fixtureCount} fixtures</strong> (incl. {laserCount} lasers)</span>
              <span aria-hidden="true">·</span>
              <span data-testid="splash-resolution-indicator">
                UI: <strong>{res.width}×{res.height}</strong> ({res.renderWidth}×{res.renderHeight} @ {formatDprLabel(res.dpr)})
              </span>
              <span aria-hidden="true">·</span>
              <span>Deep QA + Multi-Platform Verification · <strong>MIT Open Source</strong></span>
            </div>
          </div>

          <footer className="ldi-splash-actions">
            {canPlayDemo ? (
              <button
                ref={primaryBtnRef}
                type="button"
                className="ldi-btn is-vegas-primary"
                onClick={onPlayDemo}
              >
                <Play size={16} aria-hidden="true" />
                <span>Launch Stage &amp; Play Demo</span>
              </button>
            ) : (
              <button
                ref={primaryBtnRef}
                type="button"
                className="ldi-btn is-vegas-primary"
                onClick={onEnterStage}
              >
                <Sparkles size={16} aria-hidden="true" />
                <span>Enter Live 3D Stage</span>
              </button>
            )}
            {canPlayDemo && (
              <button
                type="button"
                className="ldi-btn is-secondary"
                onClick={onEnterStage}
              >
                <Sparkles size={15} aria-hidden="true" />
                <span>Enter Stage (No Audio)</span>
              </button>
            )}
            <button
              type="button"
              className="ldi-btn is-guide"
              onClick={onOpenHelp}
            >
              <BookOpen size={15} aria-hidden="true" />
              <span>4-Step Interactive Guide</span>
            </button>
          </footer>
        </div>
      </div>
    </div>
  );
};
