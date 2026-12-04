import React, { useEffect, useRef } from 'react';
import { BookOpen, CheckCircle2, Play, Sparkles, X, Zap } from 'lucide-react';
import { formatDprLabel, useViewportResolution } from '../hooks/useViewportResolution';

export interface LdiVegasSplashProps {
  fixtureCount: number;
  laserCount: number;
  canPlayDemo: boolean;
  onPlayDemo: () => void;
  onOpenHelp: () => void;
  onEnterStage: () => void;
}

const SHIPPED_SPRINTS = [
  { id: 'P1–P6', title: '16 DMX Universes · Art-Net 4 / sACN RX · Imported GDTF Playback' },
  { id: 'D1–D3', title: 'Per-Unit 3D Placement, Unified Undo & 512-Slot Graphical DMX Patch Editor' },
  { id: 'D4a', title: 'Durable Layers, Classes & Local Visibility/Lock (Show v20)' },
  { id: 'D5', title: 'NEW · Linked 2D/3D Plan, Top/Front/Side Ortho & Section Clip Views', hot: true },
  { id: 'A6', title: '3D/2D Rigging Center-of-Gravity & Point Loads CSV' },
  { id: 'V2', title: 'Portable Digest-Verified Asset Bundles (Offline v2)' },
  { id: 'E2–E3', title: 'MVR-xchange TCP Review & PosiStageNet Live 3D Stage Tracking' },
  { id: 'UX', title: '4-Step ? Help Guide · Live UI Resolution · APC40 / VR' },
];

const UPCOMING_SPRINTS = [
  { id: 'D4b', title: 'Custom Fields, DXF/MVR Layers & Color Overlays', status: 'BUILDING' },
  { id: 'E1', title: 'Declarative Equipment Packs', status: 'NEXT UP' },
  { id: 'A1', title: 'Pitched LED Walls & 3D Pose Propagation', status: 'QUEUED' },
  { id: 'V4', title: 'Venue Shell & Occupied Seating Surfaces', status: 'QUEUED' },
];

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
                LIVE CONTINUOUS DELIVERY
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
              <p className="ldi-kicker">LDI LAS VEGAS · LIVE ENGINEERING SPRINT BOARD</p>
              <h2 id="ldi-splash-title">
                STAGEFORGE <span>3D</span>
              </h2>
              <p className="ldi-manifesto">
                Production-grade open-source 3D lighting, rigging, and real-time spatial simulation —
                engineered with verified safety interlocks, deterministic load solvers, and standards-based
                MVR, GDTF, and DMX interoperability for touring teams, educators, and independent designers.
              </p>
            </header>

            <div className="ldi-board-grid">
              <section className="ldi-board-col is-shipped" aria-label="Shipped capabilities live now">
                <h3>
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>LIVE RIGHT NOW ON THIS BUILD</span>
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

              <section className="ldi-board-col is-next" aria-label="Upcoming sprints shipping during LDI">
                <h3>
                  <Zap size={14} aria-hidden="true" />
                  <span>SHIPPING LIVE ALL WEEK · REFRESH FOR MORE</span>
                </h3>
                <ul>
                  {UPCOMING_SPRINTS.map((item) => (
                    <li key={item.id}>
                      <span className="ldi-card-id is-next">{item.id}</span>
                      <span className="ldi-card-title">{item.title}</span>
                      <span className="ldi-card-status">{item.status}</span>
                    </li>
                  ))}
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
              <span>Automated Multi-Platform QA · <strong>MIT Open Source</strong></span>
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
