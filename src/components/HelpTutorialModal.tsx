import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight, BookOpen, ChevronLeft, ChevronRight, Compass,
  FileSpreadsheet, FolderOpen, Gamepad2, Keyboard, Loader2, Music2,
  Pause, Play, Radio, ShieldCheck, SlidersHorizontal, Sparkles, Wrench, X,
} from 'lucide-react';
import { helpTargetNeedsPro } from '../data/uiDensity';

export type HelpChapterId = 'easy' | 'start' | 'rig' | 'show' | 'controls' | 'play' | 'reference';

export type HelpLaunchTarget =
  | 'easyBuild'
  | 'stageDesigner'
  | 'rigBuilder'
  | 'showFiles'
  | 'importMvr'
  | 'audioSettings'
  | 'cueList'
  | 'openDesk'
  | 'apcDesk'
  | 'showControl'
  | 'dmxMonitor'
  | 'playDemo'
  | 'enterCinema'
  | 'preflight'
  | 'paperwork';

export interface HelpLaunchResult {
  ok: boolean;
  reason?: string;
}

export interface HelpLiveContext {
  rigName: string;
  fixtureCount: number;
  laserCount: number;
  cueCount: number;
  audioPlaying: boolean;
  cinemaMode: boolean;
  apcAvailable: boolean;
  desktopDmxAvailable: boolean;
  demoEligible: boolean;
  cueListAvailable: boolean;
  outputActive: boolean;
  outputLive: boolean;
  outputArmed: boolean;
  dmxMonitorVisible: boolean;
  draftBlockingReason: string | null;
  proAllowed: boolean;
}

export interface HelpTutorialModalProps {
  context: HelpLiveContext;
  onLaunch: (target: HelpLaunchTarget) => Promise<HelpLaunchResult> | HelpLaunchResult;
  onStopOutput?: () => void;
  onOpenVegasBoard?: () => void;
  onDismiss: () => void;
}

interface TutorialStep {
  title: string;
  detail: string;
}

interface LauncherSpec {
  target: HelpLaunchTarget;
  label: string;
  primary?: boolean;
  disabled?: boolean;
  disabledReason?: string;
  icon: React.ReactNode;
}

interface TutorialChapter {
  id: HelpChapterId;
  shortTitle: string;
  title: string;
  tagline: string;
  icon: React.ReactNode;
  illustrationLabel: string;
  getLaunchers?: (ctx: HelpLiveContext) => LauncherSpec[];
  renderIllustration: (opts: {
    context: HelpLiveContext;
    motionPaused: boolean;
    onToggleMotion: () => void;
    onJumpChapter: (id: HelpChapterId) => void;
    onTriggerLaunch: (target: HelpLaunchTarget) => void;
    launchingTarget: HelpLaunchTarget | null;
  }) => React.ReactNode;
  steps: TutorialStep[];
  proTip: string;
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), select:not([disabled]), input:not([disabled]), textarea:not([disabled]), a[href], [tabindex]:not([tabindex="-1"])';

function getVisibleFocusables(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => el.getClientRects().length > 0 && window.getComputedStyle(el).visibility !== 'hidden',
  );
}

function isLaunchBlocked(target: HelpLaunchTarget, ctx: HelpLiveContext): string | null {
  if (ctx.outputActive) {
    if (target === 'dmxMonitor' && ctx.dmxMonitorVisible) return null;
    return 'Physical DMX output is active or arming — stop output above before switching tools.';
  }
  if (ctx.draftBlockingReason) {
    return ctx.draftBlockingReason;
  }
  if (target === 'cueList' && !ctx.cueListAvailable) {
    return 'Stop or pause take playback/recording before editing the cue list.';
  }
  if (target === 'apcDesk' && !ctx.apcAvailable) {
    return 'The APC40 performance desk is available on recognized concert rigs.';
  }
  if (target === 'playDemo' && !ctx.demoEligible) {
    return 'Play demo starts on an untouched idle Signal Tower session.';
  }
  return null;
}

/* ---------- Animated 4-Step Workflow Hero (Chapter 1: Start Here) ---------- */

const WorkflowJourneyHero: React.FC<{
  context: HelpLiveContext;
  motionPaused: boolean;
  onToggleMotion: () => void;
  onJumpChapter: (id: HelpChapterId) => void;
  onTriggerLaunch: (target: HelpLaunchTarget) => void;
  launchingTarget: HelpLaunchTarget | null;
}> = ({ context, motionPaused, onToggleMotion, onJumpChapter, onTriggerLaunch, launchingTarget }) => {
  const step2Target: HelpLaunchTarget = context.cueListAvailable ? 'cueList' : 'audioSettings';
  const step2Label = context.cueListAvailable ? 'Open Cue List' : 'Open Audio';

  const step3Target: HelpLaunchTarget = context.apcAvailable
    ? 'apcDesk'
    : context.dmxMonitorVisible && context.outputActive
      ? 'dmxMonitor'
      : !context.proAllowed
        ? 'openDesk'
        : 'showControl';
  const step3Label = context.apcAvailable
    ? 'Open APC40 Desk'
    : context.dmxMonitorVisible && context.outputActive
      ? 'Focus DMX Monitor'
      : !context.proAllowed
        ? 'Show Desk'
        : 'Open Show Control';

  const step4Target: HelpLaunchTarget = context.demoEligible
    ? 'playDemo'
    : context.cinemaMode
      ? 'openDesk'
      : 'enterCinema';
  const step4Label = context.demoEligible
    ? 'Play demo now'
    : context.cinemaMode
      ? 'Show Desk'
      : 'Enter Cinema';

  const cards: Array<{
    num: string;
    chapterId: HelpChapterId;
    title: string;
    summary: string;
    target: HelpLaunchTarget;
    actionLabel: string;
    tone: 'cyan' | 'violet' | 'amber' | 'mint';
    scene: React.ReactNode;
  }> = [
    {
      num: '1',
      chapterId: 'rig',
      title: 'Build your rig',
      summary: 'Choose a venue or truss preset, hang moving heads, lasers & LED walls, and patch or focus individual units.',
      target: context.proAllowed ? 'stageDesigner' : 'easyBuild',
      actionLabel: context.proAllowed ? 'Open Stage Designer' : 'Open Easy Build',
      tone: 'cyan',
      scene: (
        <svg viewBox="0 0 260 94" className="help-mini-svg" aria-hidden="true">
          <defs>
            <linearGradient id="wj-rig-bg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#0b1829" />
              <stop offset="100%" stopColor="#070d16" />
            </linearGradient>
          </defs>
          <rect width="260" height="94" rx="8" fill="url(#wj-rig-bg)" />
          {/* Blueprint floor grid */}
          <path d="M18 82 L60 66 L200 66 L242 82 Z" fill="#0d2236" stroke="#1e4466" strokeWidth="1" />
          <line x1="88" y1="66" x2="72" y2="82" stroke="#183652" strokeWidth="0.9" />
          <line x1="130" y1="66" x2="130" y2="82" stroke="#183652" strokeWidth="0.9" />
          <line x1="172" y1="66" x2="188" y2="82" stroke="#183652" strokeWidth="0.9" />
          {/* Overhead truss animating cleanly into place */}
          <g className="help-rig-truss">
            <rect x="34" y="16" width="192" height="8" rx="2" fill="#16324d" stroke="#38bdf8" strokeWidth="1.2" />
            <path d="M40 16 L48 24 M56 16 L64 24 M72 16 L80 24 M88 16 L96 24 M104 16 L112 24 M120 16 L128 24 M136 16 L144 24 M152 16 L160 24 M168 16 L176 24 M184 16 L192 24 M200 16 L208 24 M216 16 L224 24" stroke="#38bdf8" strokeWidth="0.7" opacity="0.55" />
            {/* Hanging moving heads */}
            <rect x="58" y="24" width="14" height="10" rx="2" fill="#0f2940" stroke="#7dd3fc" strokeWidth="1.1" />
            <rect x="102" y="24" width="14" height="10" rx="2" fill="#0f2940" stroke="#7dd3fc" strokeWidth="1.1" />
            <rect x="144" y="24" width="14" height="10" rx="2" fill="#0f2940" stroke="#99edd8" strokeWidth="1.3" />
            <rect x="188" y="24" width="14" height="10" rx="2" fill="#0f2940" stroke="#7dd3fc" strokeWidth="1.1" />
          </g>
          {/* Focus reticle on selected unit */}
          <line x1="151" y1="34" x2="130" y2="73" stroke="#99edd8" strokeWidth="1.3" strokeDasharray="3 3" className="help-flow-line" />
          <g className="help-pulse-node">
            <circle cx="130" cy="73" r="6" fill="rgba(153,237,216,0.16)" stroke="#99edd8" strokeWidth="1.2" />
            <circle cx="130" cy="73" r="2" fill="#99edd8" />
          </g>
          {/* Patch badge */}
          <rect x="168" y="42" width="66" height="16" rx="4" fill="#0c1c2e" stroke="#38bdf8" strokeWidth="0.9" />
          <text x="201" y="53" fill="#bae6fd" fontSize="8" fontWeight="700" textAnchor="middle" fontFamily="monospace">U1.001 · MVR</text>
        </svg>
      ),
    },
    {
      num: '2',
      chapterId: 'show',
      title: 'Build your show',
      summary: 'Load music or live audio, paint lighting, laser & LED wall looks, store cues with fades & follows, or record takes.',
      target: step2Target,
      actionLabel: step2Label,
      tone: 'violet',
      scene: (
        <svg viewBox="0 0 260 94" className="help-mini-svg" aria-hidden="true">
          <defs>
            <linearGradient id="wj-show-bg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#120d26" />
              <stop offset="100%" stopColor="#080b14" />
            </linearGradient>
            <linearGradient id="wj-beam-c" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.58" />
              <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="wj-beam-p" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#c084fc" stopOpacity="0.55" />
              <stop offset="100%" stopColor="#c084fc" stopOpacity="0" />
            </linearGradient>
          </defs>
          <rect width="260" height="94" rx="8" fill="url(#wj-show-bg)" />
          {/* LED backdrop */}
          <rect x="66" y="14" width="128" height="44" rx="5" fill="#181234" stroke="#6366f1" strokeWidth="1" />
          {/* Swaying rehearsal beams */}
          <g className="help-beam-a">
            <polygon points="82,14 38,68 72,68" fill="url(#wj-beam-c)" />
            <polygon points="130,14 114,68 148,68" fill="url(#wj-beam-p)" />
          </g>
          <g className="help-beam-b">
            <polygon points="178,14 188,68 224,68" fill="url(#wj-beam-c)" />
          </g>
          {/* Audio beat bars */}
          <g transform="translate(86, 26)">
            <rect x="0" y="12" width="7" height="14" rx="2" fill="#38bdf8" className="help-eq-1" />
            <rect x="11" y="6" width="7" height="20" rx="2" fill="#818cf8" className="help-eq-2" />
            <rect x="22" y="2" width="7" height="24" rx="2" fill="#c084fc" className="help-eq-3" />
            <rect x="33" y="9" width="7" height="17" rx="2" fill="#f472b6" className="help-eq-1" />
            <rect x="44" y="4" width="7" height="22" rx="2" fill="#38bdf8" className="help-eq-2" />
            <rect x="55" y="10" width="7" height="16" rx="2" fill="#99edd8" className="help-eq-3" />
            <rect x="66" y="7" width="7" height="19" rx="2" fill="#c084fc" className="help-eq-1" />
            <rect x="77" y="13" width="7" height="13" rx="2" fill="#38bdf8" className="help-eq-2" />
          </g>
          {/* Cue strip + scanning playhead */}
          <rect x="16" y="70" width="228" height="16" rx="4" fill="#0f1526" stroke="#334155" strokeWidth="0.9" />
          <rect x="20" y="73" width="48" height="10" rx="2" fill="#1e3a5f" />
          <text x="44" y="80.5" fill="#bae6fd" fontSize="7" fontWeight="700" textAnchor="middle" fontFamily="monospace">C1 OPEN</text>
          <rect x="73" y="73" width="56" height="10" rx="2" fill="#3b1f5e" />
          <text x="101" y="80.5" fill="#e9d5ff" fontSize="7" fontWeight="700" textAnchor="middle" fontFamily="monospace">C2 BUILD</text>
          <rect x="134" y="73" width="52" height="10" rx="2" fill="#17453b" />
          <text x="160" y="80.5" fill="#99edd8" fontSize="7" fontWeight="700" textAnchor="middle" fontFamily="monospace">C3 DROP</text>
          <rect x="191" y="73" width="49" height="10" rx="2" fill="#422a13" />
          <text x="215" y="80.5" fill="#fde68a" fontSize="7" fontWeight="700" textAnchor="middle" fontFamily="monospace">C4 FINALE</text>
          <rect x="20" y="69" width="2.5" height="18" rx="1" fill="#f8fafc" className="help-playhead" />
        </svg>
      ),
    },
    {
      num: '3',
      chapterId: 'controls',
      title: 'Configure your controls',
      summary: 'Bind an APC40 mkII / Web MIDI (with Resolume Video), orbit with a gamepad, set Show Control sync, or preview Art-Net & sACN.',
      target: step3Target,
      actionLabel: step3Label,
      tone: 'amber',
      scene: (
        <svg viewBox="0 0 260 94" className="help-mini-svg" aria-hidden="true">
          <defs>
            <linearGradient id="wj-ctrl-bg" x1="0" y1="0" x2="1" y2="1">
              <stop offset="0%" stopColor="#1b1409" />
              <stop offset="100%" stopColor="#090d16" />
            </linearGradient>
          </defs>
          <rect width="260" height="94" rx="8" fill="url(#wj-ctrl-bg)" />
          {/* Left: APC40 pad matrix + faders */}
          <rect x="14" y="14" width="96" height="66" rx="6" fill="#111722" stroke="#f59e0b" strokeWidth="1" strokeOpacity="0.65" />
          <g transform="translate(21, 21)">
            <rect x="0" y="0" width="13" height="10" rx="2" fill="#38bdf8" />
            <rect x="16" y="0" width="13" height="10" rx="2" fill="#99edd8" className="help-pulse-node" />
            <rect x="32" y="0" width="13" height="10" rx="2" fill="#fbbf24" />
            <rect x="48" y="0" width="13" height="10" rx="2" fill="#c084fc" />
            <rect x="0" y="13" width="13" height="10" rx="2" fill="#1e293b" />
            <rect x="16" y="13" width="13" height="10" rx="2" fill="#f43f5e" />
            <rect x="32" y="13" width="13" height="10" rx="2" fill="#1e293b" />
            <rect x="48" y="13" width="13" height="10" rx="2" fill="#38bdf8" />
            {/* Faders */}
            <rect x="4" y="30" width="3" height="22" rx="1.5" fill="#334155" />
            <rect x="2" y="36" width="7" height="4" rx="1" fill="#99edd8" />
            <rect x="20" y="30" width="3" height="22" rx="1.5" fill="#334155" />
            <rect x="18" y="32" width="7" height="4" rx="1" fill="#38bdf8" />
            <rect x="36" y="30" width="3" height="22" rx="1.5" fill="#334155" />
            <rect x="34" y="40" width="7" height="4" rx="1" fill="#fbbf24" />
            <rect x="52" y="30" width="3" height="22" rx="1.5" fill="#334155" />
            <rect x="50" y="34" width="7" height="4" rx="1" fill="#c084fc" />
            <text x="69" y="10" fill="#fde68a" fontSize="7" fontWeight="700" fontFamily="monospace">MIDI</text>
            <text x="69" y="24" fill="#99edd8" fontSize="6.5" fontFamily="monospace">VID</text>
            <text x="69" y="38" fill="#cbd5e1" fontSize="6.5" fontFamily="monospace">PAD</text>
          </g>
          {/* Animated routing cables */}
          <path d="M110 30 C132 30, 132 30, 152 30" fill="none" stroke="#fbbf24" strokeWidth="1.5" strokeDasharray="5 4" className="help-flow-line" />
          <path d="M110 48 C132 48, 132 48, 152 48" fill="none" stroke="#99edd8" strokeWidth="1.5" strokeDasharray="5 4" className="help-flow-line" />
          <path d="M110 66 C132 66, 132 66, 152 66" fill="none" stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="5 4" className="help-flow-line" />
          {/* Right: Sync / Console / Resolume pills */}
          <rect x="152" y="16" width="94" height="19" rx="5" fill="#181b26" stroke="#fbbf24" strokeWidth="0.9" />
          <text x="199" y="28.5" fill="#fde68a" fontSize="8" fontWeight="700" textAnchor="middle" fontFamily="monospace">ART-NET / sACN</text>
          <rect x="152" y="39" width="94" height="19" rx="5" fill="#122126" stroke="#99edd8" strokeWidth="0.9" />
          <text x="199" y="51.5" fill="#a7f3d0" fontSize="8" fontWeight="700" textAnchor="middle" fontFamily="monospace">RESOLUME · MIDI</text>
          <rect x="152" y="62" width="94" height="19" rx="5" fill="#111d2e" stroke="#38bdf8" strokeWidth="0.9" />
          <text x="199" y="74.5" fill="#bae6fd" fontSize="8" fontWeight="700" textAnchor="middle" fontFamily="monospace">OSC · MTC · PAD</text>
        </svg>
      ),
    },
    {
      num: '4',
      chapterId: 'play',
      title: 'Play!',
      summary: 'Run live in Cinema mode or VR, run Pre-Flight safety checks, share Pitch Viewer, and export MVR, DXF, GLB & paperwork.',
      target: step4Target,
      actionLabel: step4Label,
      tone: 'mint',
      scene: (
        <svg viewBox="0 0 260 94" className="help-mini-svg" aria-hidden="true">
          <defs>
            <linearGradient id="wj-play-bg" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#081f1c" />
              <stop offset="100%" stopColor="#060910" />
            </linearGradient>
            <linearGradient id="wj-live-m" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#99edd8" stopOpacity="0.62" />
              <stop offset="100%" stopColor="#99edd8" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="wj-live-a" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#fbbf24" stopOpacity="0.52" />
              <stop offset="100%" stopColor="#fbbf24" stopOpacity="0" />
            </linearGradient>
          </defs>
          <rect width="260" height="94" rx="8" fill="url(#wj-play-bg)" />
          {/* Full show beams & laser fan */}
          <g className="help-beam-a">
            <polygon points="48,12 14,76 58,76" fill="url(#wj-live-m)" />
            <polygon points="130,12 96,76 164,76" fill="url(#wj-live-a)" />
          </g>
          <g className="help-beam-b">
            <polygon points="212,12 202,76 246,76" fill="url(#wj-live-m)" />
          </g>
          {/* Laser fan */}
          <line x1="130" y1="22" x2="42" y2="66" stroke="#34d399" strokeWidth="1.2" opacity="0.85" />
          <line x1="130" y1="22" x2="86" y2="68" stroke="#34d399" strokeWidth="1.2" opacity="0.85" />
          <line x1="130" y1="22" x2="174" y2="68" stroke="#34d399" strokeWidth="1.2" opacity="0.85" />
          <line x1="130" y1="22" x2="218" y2="66" stroke="#34d399" strokeWidth="1.2" opacity="0.85" />
          {/* Crowd silhouette */}
          <path d="M10 88 Q24 72 38 82 Q52 70 68 82 Q84 71 100 82 Q116 69 132 81 Q148 70 164 82 Q180 71 196 82 Q212 70 228 82 Q242 74 252 88 Z" fill="#091119" stroke="#1e3a34" strokeWidth="0.9" />
          {/* Deliverable pills */}
          <rect x="14" y="10" width="46" height="15" rx="7.5" fill="#133d33" stroke="#99edd8" strokeWidth="0.9" />
          <circle cx="23" cy="17.5" r="2.5" fill="#34d399" className="help-pulse-node" />
          <text x="41" y="20.5" fill="#d1fae5" fontSize="7.5" fontWeight="700" textAnchor="middle" fontFamily="monospace">LIVE</text>
          <rect x="150" y="10" width="96" height="15" rx="7.5" fill="#0e1b29" stroke="#38bdf8" strokeWidth="0.8" />
          <text x="198" y="20.5" fill="#bae6fd" fontSize="7" fontWeight="700" textAnchor="middle" fontFamily="monospace">MVR · PLOT · VR</text>
        </svg>
      ),
    },
  ];

  return (
    <div className={`help-journey ${motionPaused ? 'is-paused' : ''}`}>
      <div className="help-overview-bar">
        <span className="help-overview-hint">
          4 steps from empty truss to showtime — launch any tool right from a card or read its guide
        </span>
        <button
          type="button"
          className="help-motion-btn"
          aria-pressed={motionPaused}
          onClick={onToggleMotion}
        >
          {motionPaused ? <Play size={13} aria-hidden="true" /> : <Pause size={13} aria-hidden="true" />}
          <span>{motionPaused ? 'Play animation' : 'Pause animation'}</span>
        </button>
      </div>

      <div className="help-journey-grid">
        {cards.map((card, idx) => {
          const blockedReason = isLaunchBlocked(card.target, context);
          const isBusy = launchingTarget === card.target;
          const isOtherBusy = launchingTarget !== null && !isBusy;
          return (
            <article key={card.chapterId} className={`help-journey-card tone-${card.tone} step-seq-${idx + 1}`}>
              <div className="help-journey-thumb">{card.scene}</div>
              <div className="help-journey-head">
                <span className={`help-journey-badge tone-${card.tone}`} aria-hidden="true">{card.num}</span>
                <h4>{card.title}</h4>
              </div>
              <p className="help-journey-desc">{card.summary}</p>
              <div className="help-journey-actions">
                <button
                  type="button"
                  className={`help-launch-btn is-primary tone-${card.tone}`}
                  disabled={Boolean(blockedReason) || isOtherBusy}
                  aria-busy={isBusy || undefined}
                  title={blockedReason ?? undefined}
                  onClick={() => onTriggerLaunch(card.target)}
                >
                  {isBusy ? <Loader2 size={14} className="help-spin" aria-hidden="true" /> : <Play size={13} aria-hidden="true" />}
                  <span>{isBusy ? 'Opening…' : card.actionLabel}</span>
                </button>
                <button
                  type="button"
                  className="help-guide-link"
                  onClick={() => onJumpChapter(card.chapterId)}
                >
                  <span>Read guide</span>
                  <ArrowRight size={13} aria-hidden="true" />
                </button>
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
};

/* ---------- Chapter Illustrations (Steps 1–4 + Shortcuts Reference) ---------- */

const RigIllustration = () => (
  <svg viewBox="0 0 640 190" className="help-svg" aria-hidden="true">
    <rect width="640" height="190" rx="12" fill="#0b111c" />
    <rect x="20" y="18" width="388" height="154" rx="10" fill="#0f1726" stroke="#22324c" strokeWidth="1.4" />
    <line x1="40" y1="62" x2="388" y2="62" stroke="#1e2f4a" strokeWidth="1" />
    <line x1="40" y1="106" x2="388" y2="106" stroke="#1e2f4a" strokeWidth="1" />
    <line x1="40" y1="146" x2="388" y2="146" stroke="#1e2f4a" strokeWidth="1" />
    <rect x="76" y="42" width="276" height="12" rx="3" fill="#233754" stroke="#60a5fa" strokeWidth="1.4" />
    <rect x="98" y="54" width="22" height="14" rx="3" fill="#1e293b" stroke="#38bdf8" strokeWidth="1.4" />
    <rect x="164" y="54" width="22" height="14" rx="3" fill="#1e293b" stroke="#38bdf8" strokeWidth="1.4" />
    <rect x="234" y="54" width="22" height="14" rx="3" fill="#133d33" stroke="#99edd8" strokeWidth="2" />
    <rect x="304" y="54" width="22" height="14" rx="3" fill="#1e293b" stroke="#38bdf8" strokeWidth="1.4" />
    <line x1="245" y1="68" x2="210" y2="132" stroke="#99edd8" strokeWidth="1.8" strokeDasharray="4 4" />
    <circle cx="210" cy="132" r="9" fill="rgba(153,237,216,0.16)" stroke="#99edd8" strokeWidth="1.8" />
    <circle cx="210" cy="132" r="2.8" fill="#99edd8" />
    <text x="210" y="156" fill="#99edd8" fontSize="10" textAnchor="middle" fontFamily="monospace">UNIT FOCUS TARGET · CENTER STAGE</text>
    <rect x="424" y="18" width="196" height="154" rx="10" fill="#121926" stroke="#334155" strokeWidth="1.4" />
    <text x="440" y="40" fill="#99edd8" fontSize="11" fontWeight="700" fontFamily="monospace">UNIT INSPECTOR</text>
    <text x="440" y="60" fill="#e2e8f0" fontSize="10.5" fontFamily="monospace">Sharpy #3 · FOH-SR</text>
    <rect x="440" y="72" width="164" height="22" rx="5" fill="#0b111b" stroke="#334155" />
    <text x="450" y="87" fill="#7dd3fc" fontSize="10" fontFamily="monospace">Patch: U1 · Ch 041</text>
    <rect x="440" y="102" width="164" height="22" rx="5" fill="#0b111b" stroke="#334155" />
    <text x="450" y="117" fill="#fcd34d" fontSize="10" fontFamily="monospace">Focus: Cue &gt; Unit &gt; Desk</text>
    <rect x="440" y="132" width="164" height="24" rx="5" fill="#133d33" stroke="#568e80" />
    <text x="522" y="148" fill="#a7f3d0" fontSize="10" fontWeight="700" textAnchor="middle" fontFamily="monospace">Durable MVR UUID</text>
  </svg>
);

const ShowIllustration = () => (
  <svg viewBox="0 0 640 190" className="help-svg" aria-hidden="true">
    <rect width="640" height="190" rx="12" fill="#0b101d" />
    <rect x="20" y="18" width="290" height="104" rx="10" fill="#111829" stroke="#2c3e5f" strokeWidth="1.4" />
    <text x="34" y="38" fill="#7dd3fc" fontSize="11" fontWeight="700" fontFamily="monospace">AUDIO · BEAT GRID · AUTO-LD</text>
    <g transform="translate(34, 54)">
      <rect x="0" y="28" width="14" height="26" rx="3" fill="#38bdf8" />
      <rect x="20" y="14" width="14" height="40" rx="3" fill="#60a5fa" />
      <rect x="40" y="4" width="14" height="50" rx="3" fill="#818cf8" />
      <rect x="60" y="18" width="14" height="36" rx="3" fill="#a78bfa" />
      <rect x="80" y="8" width="14" height="46" rx="3" fill="#c084fc" />
      <rect x="100" y="22" width="14" height="32" rx="3" fill="#f472b6" />
      <rect x="120" y="12" width="14" height="42" rx="3" fill="#99edd8" />
      <rect x="140" y="24" width="14" height="30" rx="3" fill="#38bdf8" />
      <rect x="160" y="10" width="14" height="44" rx="3" fill="#60a5fa" />
      <rect x="180" y="20" width="14" height="34" rx="3" fill="#a78bfa" />
      <rect x="200" y="6" width="14" height="48" rx="3" fill="#99edd8" />
      <rect x="220" y="16" width="14" height="38" rx="3" fill="#38bdf8" />
    </g>
    <rect x="330" y="18" width="290" height="104" rx="10" fill="#121426" stroke="#4c3368" strokeWidth="1.4" />
    <text x="346" y="38" fill="#e9d5ff" fontSize="11" fontWeight="700" fontFamily="monospace">LED WALL · LASERS · MOTORS</text>
    <rect x="346" y="48" width="132" height="58" rx="7" fill="#1e1b4b" stroke="#818cf8" />
    <text x="412" y="75" fill="#e0e7ff" fontSize="11" fontWeight="700" textAnchor="middle" fontFamily="sans-serif">MP4 · Live Cam</text>
    <text x="412" y="92" fill="#a5b4fc" fontSize="9.5" textAnchor="middle" fontFamily="monospace">Multi-wall cues</text>
    <rect x="490" y="48" width="114" height="58" rx="7" fill="#112822" stroke="#34d399" />
    <text x="547" y="75" fill="#a7f3d0" fontSize="11" fontWeight="700" textAnchor="middle" fontFamily="sans-serif">ILDA + Motors</text>
    <text x="547" y="92" fill="#6ee7b7" fontSize="9.5" textAnchor="middle" fontFamily="monospace">Beams · Truss FX</text>
    <rect x="20" y="134" width="600" height="38" rx="8" fill="#111927" stroke="#334155" strokeWidth="1.3" />
    <rect x="32" y="142" width="102" height="22" rx="5" fill="#1a3b34" stroke="#99edd8" />
    <text x="83" y="157" fill="#a7f3d0" fontSize="10" fontWeight="700" textAnchor="middle" fontFamily="monospace">1 · INTRO</text>
    <rect x="144" y="142" width="102" height="22" rx="5" fill="#192840" stroke="#38bdf8" />
    <text x="195" y="157" fill="#bae6fd" fontSize="10" fontWeight="700" textAnchor="middle" fontFamily="monospace">2 · BUILD 3s</text>
    <rect x="256" y="142" width="102" height="22" rx="5" fill="#2c1d45" stroke="#c084fc" />
    <text x="307" y="157" fill="#e9d5ff" fontSize="10" fontWeight="700" textAnchor="middle" fontFamily="monospace">3 · DROP</text>
    <rect x="368" y="142" width="118" height="22" rx="5" fill="#3a2812" stroke="#fbbf24" />
    <text x="427" y="157" fill="#fde68a" fontSize="10" fontWeight="700" textAnchor="middle" fontFamily="monospace">TAKE TIMELINE</text>
    <rect x="498" y="142" width="110" height="22" rx="5" fill="#99edd8" />
    <text x="553" y="157" fill="#07211b" fontSize="10.5" fontWeight="800" textAnchor="middle" fontFamily="monospace">GO / STORE</text>
  </svg>
);

const ControlsIllustration = () => (
  <svg viewBox="0 0 640 190" className="help-svg" aria-hidden="true">
    <rect width="640" height="190" rx="12" fill="#0b1019" />
    {/* APC40 */}
    <rect x="20" y="18" width="210" height="154" rx="10" fill="#131924" stroke="#3b4d6b" strokeWidth="1.4" />
    <text x="34" y="39" fill="#99edd8" fontSize="11" fontWeight="700" fontFamily="monospace">APC40 mkII · WEB MIDI</text>
    <g transform="translate(34, 49)">
      <rect x="0" y="0" width="26" height="18" rx="3" fill="#38bdf8" />
      <rect x="32" y="0" width="26" height="18" rx="3" fill="#99edd8" />
      <rect x="64" y="0" width="26" height="18" rx="3" fill="#fbbf24" />
      <rect x="96" y="0" width="26" height="18" rx="3" fill="#c084fc" />
      <rect x="128" y="0" width="26" height="18" rx="3" fill="#f43f5e" />
      <rect x="0" y="24" width="26" height="18" rx="3" fill="#1e293b" />
      <rect x="32" y="24" width="26" height="18" rx="3" fill="#38bdf8" />
      <rect x="64" y="24" width="26" height="18" rx="3" fill="#1e293b" />
      <rect x="96" y="24" width="26" height="18" rx="3" fill="#34d399" />
      <rect x="128" y="24" width="26" height="18" rx="3" fill="#fbbf24" />
      <rect x="0" y="52" width="182" height="22" rx="5" fill="#1b2638" stroke="#64748b" />
      <text x="91" y="67" fill="#e2e8f0" fontSize="9.5" fontWeight="700" textAnchor="middle" fontFamily="monospace">Video Page → Resolume</text>
      <text x="91" y="96" fill="#94a3b8" fontSize="9.5" textAnchor="middle" fontFamily="monospace">Faders · Learn · Spotlight</text>
    </g>
    {/* Gamepad & Show Control */}
    <rect x="246" y="18" width="174" height="154" rx="10" fill="#121824" stroke="#334155" strokeWidth="1.4" />
    <text x="260" y="39" fill="#7dd3fc" fontSize="11" fontWeight="700" fontFamily="monospace">GAMEPAD &amp; SYNC</text>
    <rect x="260" y="50" width="146" height="48" rx="7" fill="#0d1420" stroke="#38bdf8" strokeOpacity="0.45" />
    <text x="333" y="70" fill="#e2e8f0" fontSize="10.5" fontWeight="700" textAnchor="middle" fontFamily="sans-serif">Xbox · PS · Switch</text>
    <text x="333" y="87" fill="#94a3b8" fontSize="9" textAnchor="middle" fontFamily="monospace">Orbit · Play · Cue · FX</text>
    <rect x="260" y="108" width="146" height="48" rx="7" fill="#0d1420" stroke="#a78bfa" strokeOpacity="0.45" />
    <text x="333" y="128" fill="#e9d5ff" fontSize="10.5" fontWeight="700" textAnchor="middle" fontFamily="sans-serif">Show Control Clock</text>
    <text x="333" y="145" fill="#94a3b8" fontSize="9" textAnchor="middle" fontFamily="monospace">Master · Chase · Caller</text>
    {/* DMX / Art-Net / sACN */}
    <rect x="436" y="18" width="184" height="154" rx="10" fill="#16141f" stroke="#7c5621" strokeWidth="1.4" />
    <text x="450" y="39" fill="#fbbf24" fontSize="11" fontWeight="700" fontFamily="monospace">DMX · ART-NET · sACN</text>
    <rect x="450" y="50" width="156" height="48" rx="7" fill="#0e121b" stroke="#fbbf24" strokeOpacity="0.55" />
    <text x="528" y="70" fill="#fef3c7" fontSize="10.5" fontWeight="700" textAnchor="middle" fontFamily="sans-serif">512-Ch Live Monitor</text>
    <text x="528" y="87" fill="#fcd34d" fontSize="9" textAnchor="middle" fontFamily="monospace">16 logical universes</text>
    <rect x="450" y="108" width="156" height="48" rx="7" fill="#0e121b" stroke="#38bdf8" strokeOpacity="0.5" />
    <text x="528" y="128" fill="#bae6fd" fontSize="10.5" fontWeight="700" textAnchor="middle" fontFamily="sans-serif">Desktop Console RX</text>
    <text x="528" y="145" fill="#94a3b8" fontSize="9" textAnchor="middle" fontFamily="monospace">Art-Net 4 · sACN HTP</text>
  </svg>
);

const PlayDeliverIllustration = () => (
  <svg viewBox="0 0 640 190" className="help-svg" aria-hidden="true">
    <rect width="640" height="190" rx="12" fill="#091318" />
    {/* Live Cinema + VR */}
    <rect x="20" y="18" width="194" height="154" rx="10" fill="#0f2320" stroke="#34d399" strokeWidth="1.3" />
    <text x="34" y="40" fill="#99edd8" fontSize="11" fontWeight="700" fontFamily="monospace">PERFORM LIVE</text>
    <text x="34" y="64" fill="#f8fafc" fontSize="12" fontWeight="700" fontFamily="sans-serif">Cinema Mode &amp; VR</text>
    <text x="34" y="84" fill="#a7f3d0" fontSize="10" fontFamily="sans-serif">• Clean stage view (H)</text>
    <text x="34" y="102" fill="#a7f3d0" fontSize="10" fontFamily="sans-serif">• Live desk &amp; APC40</text>
    <text x="34" y="120" fill="#a7f3d0" fontSize="10" fontFamily="sans-serif">• Enable WebXR → Enter VR</text>
    <text x="34" y="148" fill="#6ee7b7" fontSize="9.5" fontFamily="monospace">Blackout &amp; stop stays on top</text>
    {/* Pre-Flight & Pitch Viewer */}
    <rect x="228" y="18" width="194" height="154" rx="10" fill="#131926" stroke="#fbbf24" strokeWidth="1.3" />
    <text x="242" y="40" fill="#fde68a" fontSize="11" fontWeight="700" fontFamily="monospace">VERIFY &amp; SHARE</text>
    <text x="242" y="64" fill="#f8fafc" fontSize="12" fontWeight="700" fontFamily="sans-serif">Pre-Flight &amp; Viewer</text>
    <text x="242" y="84" fill="#e2e8f0" fontSize="10" fontFamily="sans-serif">• Load, power &amp; laser gate</text>
    <text x="242" y="102" fill="#e2e8f0" fontSize="10" fontFamily="sans-serif">• Read-only Pitch Viewer</text>
    <text x="242" y="120" fill="#e2e8f0" fontSize="10" fontFamily="sans-serif">• Offline .stageforge.zip</text>
    <text x="242" y="148" fill="#fcd34d" fontSize="9.5" fontFamily="monospace">Show files → Open in viewer…</text>
    {/* CAD & Paperwork */}
    <rect x="436" y="18" width="184" height="154" rx="10" fill="#101a28" stroke="#38bdf8" strokeWidth="1.3" />
    <text x="450" y="40" fill="#7dd3fc" fontSize="11" fontWeight="700" fontFamily="monospace">EXPORT PACKAGE</text>
    <text x="450" y="64" fill="#f8fafc" fontSize="12" fontWeight="700" fontFamily="sans-serif">CAD &amp; Paperwork</text>
    <text x="450" y="84" fill="#cbd5e1" fontSize="10" fontFamily="sans-serif">• MVR 1.6 (.mvr)</text>
    <text x="450" y="102" fill="#cbd5e1" fontSize="10" fontFamily="sans-serif">• Vector DXF + Stage GLB</text>
    <text x="450" y="120" fill="#cbd5e1" fontSize="10" fontFamily="sans-serif">• Lighting Plot + CSV Book</text>
    <text x="450" y="148" fill="#7dd3fc" fontSize="9.5" fontFamily="monospace">Patch · Schedule · Power</text>
  </svg>
);

const ReferenceIllustration = () => (
  <svg viewBox="0 0 640 190" className="help-svg" aria-hidden="true">
    <rect width="640" height="190" rx="12" fill="#0b1019" />
    <text x="26" y="34" fill="#99edd8" fontSize="11" fontWeight="700" fontFamily="monospace">DESK HOTKEYS</text>
    {[
      { x: 24, y: 46, w: 94, k: 'K', label: 'Blackout toggle' },
      { x: 126, y: 46, w: 68, k: 'B', label: 'Blinder' },
      { x: 202, y: 46, w: 74, k: '1 – 7', label: 'Cameras' },
      { x: 284, y: 46, w: 68, k: 'H', label: 'Cinema' },
      { x: 360, y: 46, w: 68, k: 'T', label: 'Tap BPM' },
      { x: 436, y: 46, w: 180, k: 'Ctrl/⌘+Z · Shift+Z / Y', label: 'Undo & Redo' },
    ].map((item) => (
      <g key={item.k}>
        <rect x={item.x} y={item.y} width={item.w} height="34" rx="7" fill="#182235" stroke="#475569" strokeWidth="1.2" />
        <text x={item.x + item.w / 2} y={item.y + 21} fill="#f8fafc" fontSize="10.5" fontWeight="700" textAnchor="middle" fontFamily="monospace">{item.k}</text>
        <text x={item.x + item.w / 2} y={item.y + 49} fill="#94a3b8" fontSize="9.5" textAnchor="middle" fontFamily="sans-serif">{item.label}</text>
      </g>
    ))}
    <rect x="24" y="114" width="592" height="58" rx="9" fill="#111a28" stroke="#2c3d59" strokeWidth="1.2" />
    <text x="40" y="135" fill="#7dd3fc" fontSize="10.5" fontWeight="700" fontFamily="monospace">PITCH VIEWER HOTKEYS</text>
    <text x="40" y="156" fill="#e2e8f0" fontSize="10.5" fontFamily="monospace">Space: Play / Pause   ·   → / Page Down: Next cue   ·   ← / Page Up: Previous cue</text>
  </svg>
);

const TUTORIAL_CHAPTERS: TutorialChapter[] = [
  {
    id: 'easy',
    shortTitle: 'First show',
    title: 'Your first show in 4 steps',
    tagline: 'No lighting experience needed',
    icon: <Compass size={16} aria-hidden="true" />,
    illustrationLabel: 'Overview diagram for your first show: pick a starting stage, add your song, press Play it, and make a phone clip',
    getLaunchers: () => [
      { target: 'easyBuild', label: 'Open Easy Build', primary: true, icon: <Sparkles size={14} aria-hidden="true" /> },
    ],
    renderIllustration: ({ context, motionPaused, onToggleMotion, onJumpChapter, onTriggerLaunch, launchingTarget }) => (
      <WorkflowJourneyHero
        context={context}
        motionPaused={motionPaused}
        onToggleMotion={onToggleMotion}
        onJumpChapter={onJumpChapter}
        onTriggerLaunch={onTriggerLaunch}
        launchingTarget={launchingTarget}
      />
    ),
    steps: [
      { title: '1. Pick a starting stage', detail: 'Open Easy Build and choose Club, Festival, Laser dome, or Start empty.' },
      { title: '2. Add your song', detail: 'Click Use my song so StageForge finds the song parts and follows the energy.' },
      { title: '3. Press Play it', detail: 'Watch the lights follow your song automatically — Space plays and pauses.' },
      { title: '4. Make a phone clip', detail: 'Click Make a phone clip to export a 9:16 video for sharing.' },
    ],
    proTip: 'Skip or finish the guided coach anytime; pass ?coach=1 in the URL to see it again.',
  },
  {
    id: 'start',
    shortTitle: 'Start Here',
    title: 'How to Build & Run a Show in 4 Steps',
    tagline: 'Jump straight into any step below — every launcher opens the real tool on your live stage.',
    icon: <Compass size={16} aria-hidden="true" />,
    illustrationLabel: 'Interactive 4-step workflow: Build your rig, Build your show, Configure your controls, and Play',
    renderIllustration: ({ context, motionPaused, onToggleMotion, onJumpChapter, onTriggerLaunch, launchingTarget }) => (
      <WorkflowJourneyHero
        context={context}
        motionPaused={motionPaused}
        onToggleMotion={onToggleMotion}
        onJumpChapter={onJumpChapter}
        onTriggerLaunch={onTriggerLaunch}
        launchingTarget={launchingTarget}
      />
    ),
    steps: [
      {
        title: '1. Build your rig',
        detail: 'Start from Signal Tower or any preset in Rig Builder, customize truss, walls, and individual fixtures in Stage Designer, or import an MVR file.',
      },
      {
        title: '2. Build your show',
        detail: 'Load music (MP3/WAV, live mic, or computer audio), shape looks across Lighting, Lasers, LED Walls, and Motors & FX, then store cues or record a take.',
      },
      {
        title: '3. Configure your controls',
        detail: 'Perform on the on-screen APC40 desk or plug in hardware MIDI (with Resolume Video forwarding), grab a gamepad, set Show Control sync, or preview Art-Net 4 / sACN.',
      },
      {
        title: '4. Play! Live, share & export',
        detail: 'Run your show in Cinema mode or WebXR, verify Pre-Flight safety checks, hand off a read-only Pitch Viewer, or export MVR, DXF, Stage GLB, and full paperwork.',
      },
    ],
    proTip: 'Every Edit, Rig, and Cue change flows through unified Undo (Ctrl/⌘+Z) and Redo (Ctrl/⌘+Shift+Z or Ctrl/⌘+Y) — explore freely.',
  },
  {
    id: 'rig',
    shortTitle: '1. Build your rig',
    title: '1. Build your rig',
    tagline: 'Lay out truss, stages, LED walls, moving heads, lasers, and per-unit DMX patch & focus.',
    icon: <Wrench size={16} aria-hidden="true" />,
    illustrationLabel: 'Stage Designer overhead truss with per-unit patch, focus target, and durable MVR UUID',
    getLaunchers: (ctx) => [
      { target: 'stageDesigner', label: 'Open Stage Designer', primary: true, icon: <Wrench size={14} aria-hidden="true" /> },
      { target: 'rigBuilder', label: 'Open Rig Builder', icon: <Sparkles size={14} aria-hidden="true" /> },
      { target: 'importMvr', label: 'Import MVR / Show', icon: <FolderOpen size={14} aria-hidden="true" />, disabled: Boolean(isLaunchBlocked('importMvr', ctx)) },
    ],
    renderIllustration: () => <RigIllustration />,
    steps: [
      {
        title: 'Pick a venue or preset fast',
        detail: 'Open Rig Builder for instant club, arena, and Signal Tower templates, or click Design stage for full 3D layout editing.',
      },
      {
        title: 'Arrange truss, LED walls & floor FX',
        detail: 'Place hangs, main and secondary LED walls, floor movers, lasers, and scenic elements with live spatial dimensions.',
      },
      {
        title: 'Patch, label & focus any single unit',
        detail: 'Select an individual fixture in Stage Designer to set its position, orientation, label, DMX address, and default focus (Cue > Unit default > Desk).',
      },
      {
        title: 'Import MVR rigs with pre-flight review',
        detail: 'Use Show files → Open show or rig… to inspect an incoming .mvr file before committing it, preserving durable UUIDs across round-trips.',
      },
    ],
    proTip: 'Toggle the Measure overlay in the top bar anytime to inspect truss trim heights, beam throw distances, and laser clearances.',
  },
  {
    id: 'show',
    shortTitle: '2. Build your show',
    title: '2. Build your show',
    tagline: 'Sync audio, dial in looks across every department, and sequence cues or recorded takes.',
    icon: <Music2 size={16} aria-hidden="true" />,
    illustrationLabel: 'Audio beat grid, LED wall media, ILDA lasers, cue stack, and take timeline',
    getLaunchers: (ctx) => [
      { target: 'audioSettings', label: 'Open Audio Settings', primary: true, icon: <SlidersHorizontal size={14} aria-hidden="true" /> },
      { target: 'cueList', label: 'Open Cue List', icon: <BookOpen size={14} aria-hidden="true" />, disabled: !ctx.cueListAvailable },
      ...(ctx.cinemaMode ? [{ target: 'openDesk' as const, label: 'Show Desk', icon: <Sparkles size={14} aria-hidden="true" /> }] : []),
    ],
    renderIllustration: () => <ShowIllustration />,
    steps: [
      {
        title: 'Load music or live sound',
        detail: 'Open Audio settings to load an MP3/WAV file (with automatic beat-grid detection), turn on Mic or Computer audio, or run the built-in Signal Tower track.',
      },
      {
        title: 'Dial in Lighting, Lasers, LED & Motors',
        detail: 'Use the bottom desk tabs to shape beam/wash color, zoom, movement, ILDA laser patterns, custom LED wall video/cameras, haze, and Motors & FX.',
      },
      {
        title: 'Store & sequence cues',
        detail: 'Click Store cue on the desk to save the current look, then open Edit cue list to reorder cues, rename looks, mark blackouts, and set fade/follow times or video start times.',
      },
      {
        title: 'Record takes or let Auto-LD drive',
        detail: 'Use GO and Back to step live cues, hit Record take to capture real-time transitions, or turn on Auto-LD for beat-reactive looks.',
      },
    ],
    proTip: 'When the built-in Signal Tower demo track is active, tempo controls lock to its authored beat map; load your own track or synth demo to tap or nudge BPM freely.',
  },
  {
    id: 'controls',
    shortTitle: '3. Configure your controls',
    title: '3. Configure your controls',
    tagline: 'Hook up hardware MIDI, Resolume video triggers, gamepads, Show Control sync, and console DMX preview.',
    icon: <Gamepad2 size={16} aria-hidden="true" />,
    illustrationLabel: 'Akai APC40 mkII, Resolume video page, gamepads, Show Control clock, and DMX/Art-Net/sACN monitor',
    getLaunchers: (ctx) => [
      ...(ctx.apcAvailable ? [{ target: 'apcDesk' as const, label: 'Open APC40 Desk', primary: true, icon: <Gamepad2 size={14} aria-hidden="true" /> }] : []),
      { target: 'showControl', label: 'Open Show Control', primary: !ctx.apcAvailable, icon: <Radio size={14} aria-hidden="true" /> },
      {
        target: 'dmxMonitor',
        label: ctx.outputActive && ctx.dmxMonitorVisible ? 'Focus DMX Monitor' : 'Open DMX Monitor',
        icon: <Radio size={14} aria-hidden="true" />,
      },
    ],
    renderIllustration: () => <ControlsIllustration />,
    steps: [
      {
        title: 'Use the APC40 mkII desk (hardware or screen)',
        detail: 'Open the APC40 Performance panel for 40 color/look/palette pads, 9 faders, and 1-click MIDI Learn — or plug in a USB MIDI controller in Chrome/Edge.',
      },
      {
        title: 'Forward Video page triggers to Resolume',
        detail: 'Switch the APC40 desk to Video page and choose a Resolume MIDI output port to fire VJ clips while keeping lighting blackouts and faders on StageForge.',
      },
      {
        title: 'Perform & orbit with a gamepad',
        detail: 'Connect an Xbox, PlayStation, or Switch controller to orbit the 3D camera, fire cues, play/pause, and trigger momentary FX.',
      },
      {
        title: 'Sync clocks & preview Art-Net 4 / sACN',
        detail: 'Open Show Control for Master, Chase TC (MTC/Art-Net TC), or Cue Caller (OSC/MSC). Open DMX Monitor to inspect 512-channel levels — and in the desktop app, preview live Art-Net 4 (pinned sender) or IPv4 unicast sACN (priority + HTP dimmer merge).',
      },
    ],
    proTip: 'While live or armed physical DMX is active, Help stays in safe browse mode and the live Blackout & stop button always stays clickable above this window.',
  },
  {
    id: 'play',
    shortTitle: '4. Play!',
    title: '4. Play!',
    tagline: 'Take the stage in Cinema mode or VR, pass Pre-Flight, share Pitch Viewer, and deliver crew paperwork.',
    icon: <Play size={16} aria-hidden="true" />,
    illustrationLabel: 'Live Cinema and WebXR performance, Pre-Flight checks, Pitch Viewer, and MVR/DXF/GLB/Paperwork exports',
    getLaunchers: (ctx) => [
      ctx.demoEligible
        ? { target: 'playDemo', label: 'Play demo now', primary: true, icon: <Play size={14} aria-hidden="true" /> }
        : ctx.cinemaMode
          ? { target: 'openDesk', label: 'Show Desk', primary: true, icon: <Sparkles size={14} aria-hidden="true" /> }
          : { target: 'enterCinema', label: 'Enter Cinema', primary: true, icon: <Play size={14} aria-hidden="true" /> },
      { target: 'preflight', label: 'Open Pre-Flight', icon: <ShieldCheck size={14} aria-hidden="true" /> },
      { target: 'paperwork', label: 'Open Paperwork', icon: <FileSpreadsheet size={14} aria-hidden="true" /> },
      { target: 'showFiles', label: 'Show Files & Exports', icon: <FolderOpen size={14} aria-hidden="true" /> },
    ],
    renderIllustration: () => <PlayDeliverIllustration />,
    steps: [
      {
        title: 'Perform in clean Cinema mode or full Desk',
        detail: 'Press H (or click Enter Cinema) for distraction-free playback with Play, Show desk, and Help. On phones, StageForge launches straight into Cinema mode.',
      },
      {
        title: 'Run Pre-Flight before load-in',
        detail: 'Open Pre-Flight to check truss load margins, 3-phase power balance, DMX patch conflicts, and explicit laser safety acknowledgements.',
      },
      {
        title: 'Export CAD & crew paperwork',
        detail: 'From Show files export MVR 1.6 (.mvr), Vector DXF, Stage GLB, and self-contained .stageforge.zip bundles; from Gear & cost open Paperwork for printable plots and CSV schedules.',
      },
      {
        title: 'Share Pitch Viewer or walk onstage in VR',
        detail: 'Hand clients a read-only walkthrough via Show files → Open in viewer… (or ?view). On a WebXR headset, enable Immersive VR audience preview (experimental) in Display and safety settings, select Enter VR on stage, and confirm the first-entry safety acknowledgement.',
      },
    ],
    proTip: 'Use Save show bundle (.stageforge.zip) when sending a show to another machine — it packs your rig, cues, audio, and LED media into one offline file.',
  },
  {
    id: 'reference',
    shortTitle: 'Shortcuts & Info',
    title: 'Shortcuts & Quick Reference',
    tagline: 'Verified hotkeys for Desk and Pitch Viewer, plus focus precedence and preview safety controls.',
    icon: <Keyboard size={16} aria-hidden="true" />,
    illustrationLabel: 'Desk and Pitch Viewer keyboard shortcut cheatsheet',
    renderIllustration: () => <ReferenceIllustration />,
    steps: [
      {
        title: 'Desk hotkeys',
        detail: 'Space toggles operator blackout in Pro. In Watch, Lights and Build, Space plays and pauses, and K toggles blackout at every level. B holds momentary blinder, keys 1–7 jump between camera presets, H toggles Cinema mode, T taps tempo, and G / R toggle 3D Move / Rotate gizmos for selected fixtures or custom GLBs in Linked Plan mode.',
      },
      {
        title: 'Pitch Viewer hotkeys',
        detail: 'In read-only Pitch Viewer, Space plays or pauses the show/take, → or Page Down steps to the next cue, and ← or Page Up steps back.',
      },
      {
        title: 'Undo, Redo & focus precedence',
        detail: 'Use Ctrl/⌘+Z to Undo and Ctrl/⌘+Shift+Z or Ctrl/⌘+Y to Redo structural/rig/cue changes. Fixture aim resolves as Cue focus > Unit default focus > Desk target.',
      },
      {
        title: 'Display & safety settings',
        detail: 'Adjust bloom, quality tier, True colour, WebXR, and the default ≤3 flashes/s preview strobe limiter in Display and safety settings.',
      },
    ],
    proTip: 'Press Escape anytime to close this guide and jump right back to the button you opened it from.',
  },
];

const REFERENCE_WORKFLOW_JUMPS: Array<{ id: HelpChapterId; label: string }> = [
  { id: 'rig', label: '1. Build your rig' },
  { id: 'show', label: '2. Build your show' },
  { id: 'controls', label: '3. Configure your controls' },
  { id: 'play', label: '4. Play!' },
];

export const HelpTutorialModal: React.FC<HelpTutorialModalProps> = ({ context, onLaunch, onStopOutput, onOpenVegasBoard, onDismiss }) => {
  const [chapterId, setChapterId] = useState<HelpChapterId>('start');
  const [motionPaused, setMotionPaused] = useState(false);
  const [launchingTarget, setLaunchingTarget] = useState<HelpLaunchTarget | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const dialogRef = useRef<HTMLDivElement>(null);
  const closeBtnRef = useRef<HTMLButtonElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const chapterHeadingRef = useRef<HTMLHeadingElement>(null);
  const onDismissRef = useRef(onDismiss);
  onDismissRef.current = onDismiss;
  const mountedRef = useRef(true);

  const chapterIndex = Math.max(0, TUTORIAL_CHAPTERS.findIndex((c) => c.id === chapterId));
  const chapter = TUTORIAL_CHAPTERS[chapterIndex] ?? TUTORIAL_CHAPTERS[0];
  const isFirst = chapterIndex === 0;
  const isLast = chapterIndex === TUTORIAL_CHAPTERS.length - 1;

  useEffect(() => {
    mountedRef.current = true;
    closeBtnRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onDismissRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = getVisibleFocusables(dialogRef.current);
        if (focusables.length === 0) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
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
    };
  }, []);

  useEffect(() => {
    bodyRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [chapterId]);

  const jumpToChapter = (id: HelpChapterId, focusHeading = false) => {
    setChapterId(id);
    setStatusMessage(null);
    if (focusHeading) {
      requestAnimationFrame(() => {
        chapterHeadingRef.current?.focus();
      });
    }
  };

  const handleTriggerLaunch = (target: HelpLaunchTarget) => {
    if (launchingTarget !== null) return;
    const blocked = isLaunchBlocked(target, context);
    if (blocked) {
      setStatusMessage(blocked);
      return;
    }
    setStatusMessage(null);
    setLaunchingTarget(target);
    let result: Promise<HelpLaunchResult> | HelpLaunchResult;
    try {
      result = onLaunch(target);
    } catch (err) {
      if (mountedRef.current) {
        setLaunchingTarget(null);
        setStatusMessage(err instanceof Error ? err.message : 'Could not open that tool.');
      }
      return;
    }
    if (result && typeof (result as Promise<HelpLaunchResult>).then === 'function') {
      void (result as Promise<HelpLaunchResult>).then(
        (res) => {
          if (!mountedRef.current) return;
          setLaunchingTarget(null);
          if (!res.ok && res.reason) setStatusMessage(res.reason);
        },
        (err: unknown) => {
          if (!mountedRef.current) return;
          setLaunchingTarget(null);
          setStatusMessage(err instanceof Error ? err.message : 'Could not open that tool.');
        },
      );
    } else {
      const syncRes = result as HelpLaunchResult;
      if (mountedRef.current) {
        setLaunchingTarget(null);
        if (!syncRes.ok && syncRes.reason) setStatusMessage(syncRes.reason);
      }
    }
  };

  const fixtureSummary = context.laserCount > 0
    ? `${context.fixtureCount} fixtures (incl. ${context.laserCount} ${context.laserCount === 1 ? 'laser' : 'lasers'})`
    : `${context.fixtureCount} fixtures`;
  const cueSummary = `${context.cueCount} ${context.cueCount === 1 ? 'cue' : 'cues'}`;

  const rawLaunchers = chapter.getLaunchers ? chapter.getLaunchers(context) : [];
  const launchers = context.proAllowed
    ? rawLaunchers
    : rawLaunchers.filter((action) => !helpTargetNeedsPro(action.target));

  return (
    <div
      className="help-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onDismiss();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-tutorial-title"
        className="help-modal"
      >
        <header className="help-modal-header">
          <div className="help-modal-title-group">
            <BookOpen size={20} className="help-modal-icon" aria-hidden="true" />
            <div>
              <h2 id="help-tutorial-title">StageForge 3D · Interactive Guide</h2>
              <p className="help-modal-subtitle">
                Current show: <strong>{context.rigName}</strong> · {fixtureSummary} · {cueSummary}
                {context.audioPlaying ? ' · Audio playing' : ''}
              </p>
            </div>
          </div>
          <div className="help-modal-header-actions">
            {onOpenVegasBoard && !context.outputActive && (
              <button
                type="button"
                className="help-vegas-btn"
                onClick={onOpenVegasBoard}
              >
                <Sparkles size={14} aria-hidden="true" />
                <span>LDI Vegas Board</span>
              </button>
            )}
            <button
              ref={closeBtnRef}
              type="button"
              className="help-close-btn"
              aria-label="Close help"
              onClick={onDismiss}
            >
              <X size={16} aria-hidden="true" />
              <span>Close</span>
            </button>
          </div>
        </header>

        <div className="help-modal-layout">
          <nav className="help-chapter-nav" aria-label="Tutorial chapters">
            {TUTORIAL_CHAPTERS.map((item) => {
              const active = item.id === chapter.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`help-chapter-tab ${active ? 'is-active' : ''}`}
                  aria-current={active ? 'step' : undefined}
                  onClick={() => jumpToChapter(item.id, false)}
                >
                  {item.icon}
                  <span>{item.shortTitle}</span>
                </button>
              );
            })}
          </nav>

          <div ref={bodyRef} className="help-chapter-body">
            {context.outputActive && (
              <div role="status" className="help-live-banner is-warn">
                <div className="help-live-banner-row">
                  <span>
                    Physical DMX output is {context.outputLive ? 'live' : context.outputArmed ? 'armed' : 'active'} — Help is in browse-only mode so live output is never interrupted.
                  </span>
                  {onStopOutput && (context.outputLive || context.outputArmed) && (
                    <button
                      type="button"
                      className="help-stop-dmx-btn"
                      onClick={onStopOutput}
                    >
                      {context.outputLive ? 'Blackout & stop' : 'Disarm output'}
                    </button>
                  )}
                </div>
              </div>
            )}

            {statusMessage && (
              <div role="status" aria-live="polite" className="help-live-banner is-info">
                {statusMessage}
              </div>
            )}

            <div className="help-chapter-heading">
              <span className="help-chapter-pill">
                {chapter.id === 'start'
                  ? '4-STEP SHOW WORKFLOW'
                  : `CHAPTER ${chapterIndex + 1} OF ${TUTORIAL_CHAPTERS.length}`}
              </span>
              <h3 ref={chapterHeadingRef} tabIndex={-1}>{chapter.title}</h3>
              <p>{chapter.tagline}</p>
            </div>

            {launchers.length > 0 && (
              <div className="help-action-strip" role="group" aria-label={`Try ${chapter.shortTitle} now`}>
                <span className="help-action-strip-label">Try it now:</span>
                {launchers.map((action) => {
                  const blockedReason = isLaunchBlocked(action.target, context);
                  const isBusy = launchingTarget === action.target;
                  const isOtherBusy = launchingTarget !== null && !isBusy;
                  return (
                    <button
                      key={action.target}
                      type="button"
                      className={`help-launch-btn ${action.primary ? 'is-primary' : 'is-secondary'}`}
                      disabled={Boolean(blockedReason) || Boolean(action.disabled) || isOtherBusy}
                      aria-busy={isBusy || undefined}
                      title={blockedReason ?? action.disabledReason ?? undefined}
                      onClick={() => handleTriggerLaunch(action.target)}
                    >
                      {isBusy ? <Loader2 size={14} className="help-spin" aria-hidden="true" /> : action.icon}
                      <span>{isBusy ? 'Opening…' : action.label}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {chapter.id === 'reference' && (
              <div className="help-action-strip" role="group" aria-label="Jump to workflow step">
                <span className="help-action-strip-label">Jump to step:</span>
                {REFERENCE_WORKFLOW_JUMPS.map((jump) => (
                  <button
                    key={jump.id}
                    type="button"
                    className="help-guide-link"
                    onClick={() => jumpToChapter(jump.id, true)}
                  >
                    <span>{jump.label}</span>
                    <ArrowRight size={13} aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}

            <figure
              className="help-illustration-frame"
              role={chapter.id === 'start' ? undefined : 'img'}
              aria-label={chapter.id === 'start' ? undefined : chapter.illustrationLabel}
            >
              {chapter.renderIllustration({
                context,
                motionPaused,
                onToggleMotion: () => setMotionPaused((prev) => !prev),
                onJumpChapter: (id) => jumpToChapter(id, true),
                onTriggerLaunch: handleTriggerLaunch,
                launchingTarget,
              })}
            </figure>

            <ol className="help-steps">
              {chapter.steps.map((step, i) => (
                <li key={step.title} className="help-step-card">
                  <span className="help-step-num" aria-hidden="true">{i + 1}</span>
                  <div>
                    <h4>{step.title}</h4>
                    <p>{step.detail}</p>
                  </div>
                </li>
              ))}
            </ol>

            <aside className="help-pro-tip">
              <strong>Pro Tip:</strong> {chapter.proTip}
            </aside>
          </div>
        </div>

        <footer className="help-modal-footer">
          <button
            type="button"
            className="help-nav-btn"
            disabled={isFirst}
            onClick={() => {
              if (!isFirst) jumpToChapter(TUTORIAL_CHAPTERS[chapterIndex - 1].id, false);
            }}
          >
            <ChevronLeft size={15} aria-hidden="true" />
            <span>Previous</span>
          </button>

          <span className="help-footer-progress">
            {chapterIndex + 1} / {TUTORIAL_CHAPTERS.length} · {chapter.shortTitle}
          </span>

          {isLast ? (
            <button
              type="button"
              className="help-nav-btn is-primary"
              onClick={onDismiss}
            >
              <span>Done</span>
            </button>
          ) : (
            <button
              type="button"
              className="help-nav-btn is-primary"
              onClick={() => jumpToChapter(TUTORIAL_CHAPTERS[chapterIndex + 1].id, false)}
            >
              <span>Next</span>
              <ChevronRight size={15} aria-hidden="true" />
            </button>
          )}
        </footer>
      </div>
    </div>
  );
};
