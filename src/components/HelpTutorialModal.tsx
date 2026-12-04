import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRight, BookOpen, ChevronLeft, ChevronRight, CircleHelp, Compass,
  FileSpreadsheet, Gamepad2, Keyboard, Music2, Pause, Play, Radio, Sparkles, Wrench, X,
} from 'lucide-react';

interface TutorialStep {
  title: string;
  detail: string;
}

interface TutorialChapter {
  id: string;
  shortTitle: string;
  title: string;
  tagline: string;
  icon: React.ReactNode;
  illustrationLabel: string;
  renderIllustration: (opts: {
    onJumpChapter: (index: number) => void;
    motionPaused: boolean;
    onToggleMotion: () => void;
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

interface OverviewNode {
  label: string;
  meta: string;
  chapterIndex: number;
  tone: 'cyan' | 'mint' | 'amber' | 'slate';
}

const OVERVIEW_INPUTS: OverviewNode[] = [
  { label: 'Audio & Beat Grid', meta: 'Demo · MP3 · Mic · Computer audio', chapterIndex: 3, tone: 'cyan' },
  { label: 'APC40 · MIDI · Gamepad', meta: 'Resolume Video + stick orbit', chapterIndex: 4, tone: 'mint' },
  { label: 'Art-Net & sACN RX', meta: 'Desktop UDP · Pinned / CID+HTP', chapterIndex: 5, tone: 'amber' },
  { label: 'MVR · ILDA · Media', meta: 'Show JSON · .zip · .ild import', chapterIndex: 6, tone: 'slate' },
];

const OVERVIEW_CORE: OverviewNode[] = [
  { label: 'Cue Stack · Takes · Auto-LD', meta: 'GO · Store cue · Fades · Lasers · Motors', chapterIndex: 1, tone: 'cyan' },
  { label: 'Stage Designer & Per-Unit', meta: 'Pose · Patch · Focus · Durable IDs', chapterIndex: 2, tone: 'mint' },
  { label: 'Undo/Redo & Safety Barriers', meta: '≤3/s Flash Limiter · Output Interlock', chapterIndex: 1, tone: 'amber' },
];

const OVERVIEW_OUTPUTS: OverviewNode[] = [
  { label: '3D Stage & LED Walls', meta: 'Volumetric beams · Lasers · Crowd', chapterIndex: 3, tone: 'mint' },
  { label: 'MVR · DXF · Stage GLB', meta: 'Round-trip CAD & 3D export', chapterIndex: 6, tone: 'cyan' },
  { label: 'Paperwork & Pre-Flight', meta: 'Plot · Loads · Power · CSV Book', chapterIndex: 6, tone: 'amber' },
  { label: 'WebXR & Pitch Viewer', meta: 'VR walk-in · Open in viewer…', chapterIndex: 7, tone: 'slate' },
];

const SystemOverviewDiagram: React.FC<{
  onJumpChapter: (index: number) => void;
  motionPaused: boolean;
  onToggleMotion: () => void;
}> = ({ onJumpChapter, motionPaused, onToggleMotion }) => (
  <div className={`help-overview-diagram ${motionPaused ? 'is-paused' : ''}`}>
    <div className="help-overview-bar">
      <span className="help-overview-hint">
        Interactive architecture map — select any capability card to jump to its chapter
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

    <div className="help-overview-stage">
      {/* Decorative animated signal-flow SVG layer behind the 3-column grid on desktop */}
      <svg className="help-overview-wires" viewBox="0 0 640 272" preserveAspectRatio="none" aria-hidden="true">
        <path d="M196 48 C216 48, 214 78, 228 78" className="help-flow-line flow-cyan" />
        <path d="M196 108 C214 108, 214 118, 228 118" className="help-flow-line flow-mint" />
        <path d="M196 168 C214 168, 214 164, 228 164" className="help-flow-line flow-amber" />
        <path d="M196 228 C216 228, 214 202, 228 202" className="help-flow-line flow-cyan" />

        <path d="M412 78 C426 78, 424 48, 444 48" className="help-flow-line flow-mint" />
        <path d="M412 118 C426 118, 426 108, 444 108" className="help-flow-line flow-cyan" />
        <path d="M412 164 C426 164, 426 168, 444 168" className="help-flow-line flow-amber" />
        <path d="M412 202 C426 202, 424 228, 444 228" className="help-flow-line flow-mint" />
      </svg>

      <div className="help-overview-grid">
        {/* Column 1: Inputs */}
        <section className="help-overview-col" aria-label="Inputs and live interfaces">
          <div className="help-col-title is-cyan">Inputs &amp; Interfaces</div>
          <div className="help-node-stack">
            {OVERVIEW_INPUTS.map((node) => (
              <button
                key={node.label}
                type="button"
                className={`help-node-card tone-${node.tone}`}
                onClick={() => onJumpChapter(node.chapterIndex)}
              >
                <span className={`help-node-dot dot-${node.tone}`} aria-hidden="true" />
                <span className="help-node-text">
                  <strong>{node.label}</strong>
                  <small>{node.meta}</small>
                </span>
                <ArrowRight size={14} className="help-node-arrow" aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>

        {/* Column 2: StageForge 3D Core */}
        <section className="help-overview-col help-overview-core" aria-label="StageForge 3D core engine">
          <div className="help-core-header">
            <svg className="help-core-beams" viewBox="0 0 200 44" aria-hidden="true">
              <defs>
                <linearGradient id="ov-core-beam" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#38bdf8" stopOpacity="0.48" />
                  <stop offset="100%" stopColor="#38bdf8" stopOpacity="0.02" />
                </linearGradient>
              </defs>
              <polygon points="55,2 25,44 85,44" fill="url(#ov-core-beam)" className="help-beam-sway" />
              <polygon points="145,2 115,44 175,44" fill="url(#ov-core-beam)" className="help-beam-sway-alt" />
            </svg>
            <div className="help-col-title is-mint">StageForge 3D Core</div>
            <div className="help-core-sub">16 Logical Universes · Zero Install</div>
          </div>
          <div className="help-node-stack">
            {OVERVIEW_CORE.map((node) => (
              <button
                key={node.label}
                type="button"
                className={`help-node-card tone-${node.tone}`}
                onClick={() => onJumpChapter(node.chapterIndex)}
              >
                <span className="help-node-text">
                  <strong>{node.label}</strong>
                  <small>{node.meta}</small>
                </span>
                <ArrowRight size={14} className="help-node-arrow" aria-hidden="true" />
              </button>
            ))}
          </div>
          {/* Clearly non-interactive animated status strip */}
          <div className="help-core-clock" aria-hidden="true">
            <span>TIMELINE · SYNC CLOCK</span>
            <div className="help-clock-track">
              <i className="help-clock-pulse" />
            </div>
          </div>
        </section>

        {/* Column 3: Outputs */}
        <section className="help-overview-col" aria-label="3D visuals and production outputs">
          <div className="help-col-title is-amber">3D Stage &amp; Outputs</div>
          <div className="help-node-stack">
            {OVERVIEW_OUTPUTS.map((node) => (
              <button
                key={node.label}
                type="button"
                className={`help-node-card tone-${node.tone}`}
                onClick={() => onJumpChapter(node.chapterIndex)}
              >
                <span className="help-node-text">
                  <strong>{node.label}</strong>
                  <small>{node.meta}</small>
                </span>
                <ArrowRight size={14} className="help-node-arrow" aria-hidden="true" />
              </button>
            ))}
          </div>
        </section>
      </div>
    </div>
  </div>
);

const SvgDeskCues = () => (
  <svg viewBox="0 0 640 230" className="help-svg" role="img" aria-label="Cue stack crossfade, live desk controls, and flash limiter diagram">
    <rect x="6" y="6" width="628" height="218" rx="12" fill="#0b1019" stroke="#2c3a4c" strokeWidth="1.5" />
    <rect x="22" y="22" width="186" height="186" rx="8" fill="#141c28" stroke="#334155" />
    <text x="36" y="44" fill="#99edd8" fontSize="11.5" fontWeight="700" fontFamily="system-ui, sans-serif">1. CUE STACK &amp; FADES</text>
    {['Q1 · Opening Wash (2.0s)', 'Q2 · Verse Cyan (1.5s)', 'Q3 · Chorus Strobe (0.4s)', 'Q4 · Solo Spot (1.2s)'].map((q, i) => (
      <g key={q} transform={`translate(34, ${58 + i * 33})`}>
        <rect width="162" height="25" rx="5" fill={i === 1 ? '#233933' : '#1e293b'} stroke={i === 1 ? '#99edd8' : '#334155'} />
        <text x="10" y="16" fill={i === 1 ? '#99edd8' : '#e2e8f0'} fontSize="10" fontWeight={i === 1 ? '700' : '500'} fontFamily="system-ui, sans-serif">{q}</text>
      </g>
    ))}
    <rect x="34" y="191" width="162" height="10" rx="5" fill="#1e293b" />
    <rect x="34" y="191" width="96" height="10" rx="5" fill="#38bdf8" />

    <rect x="226" y="22" width="188" height="186" rx="8" fill="#141c28" stroke="#334155" />
    <text x="240" y="44" fill="#38bdf8" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">2. LIGHTS · LASERS · MOTORS</text>
    {[72, 110, 56, 94].map((val, idx) => (
      <g key={idx} transform={`translate(${244 + idx * 42}, 62)`}>
        <rect x="8" y="0" width="8" height="96" rx="4" fill="#0f172a" stroke="#334155" />
        <rect x="8" y={96 - val} width="8" height={val} rx="4" fill={idx === 2 ? '#ffb454' : '#38bdf8'} />
        <rect x="2" y={90 - val} width="20" height="12" rx="3" fill="#e2e8f0" />
        <text x="12" y="114" textAnchor="middle" fill="#cbd5e1" fontSize="9" fontFamily="system-ui, sans-serif">{['DIM', 'COL', 'LSR', 'MTR'][idx]}</text>
      </g>
    ))}
    <text x="240" y="196" fill="#cbd5e1" fontSize="9.5" fontFamily="system-ui, sans-serif">Optics · Prism · Focus · ILDA .ild</text>

    <rect x="432" y="22" width="186" height="186" rx="8" fill="#141c28" stroke="#334155" />
    <text x="446" y="44" fill="#ffb454" fontSize="11.5" fontWeight="700" fontFamily="system-ui, sans-serif">3. LIMITERS &amp; UNDO</text>
    <rect x="446" y="60" width="158" height="42" rx="6" fill="#3f1720" stroke="#f87171" />
    <text x="458" y="78" fill="#fecaca" fontSize="10.5" fontWeight="700" fontFamily="system-ui, sans-serif">Master Blackout</text>
    <text x="458" y="93" fill="#fca5a5" fontSize="9" fontFamily="system-ui, sans-serif">Overrides cues, bumps &amp; preview</text>

    <rect x="446" y="112" width="158" height="38" rx="6" fill="#1e293b" stroke="#38bdf8" strokeOpacity="0.6" />
    <text x="458" y="129" fill="#bae6fd" fontSize="10" fontWeight="700" fontFamily="system-ui, sans-serif">≤3/s Flash Limiter</text>
    <text x="458" y="143" fill="#cbd5e1" fontSize="9" fontFamily="system-ui, sans-serif">Default ceiling · session override</text>

    <rect x="446" y="160" width="158" height="36" rx="6" fill="#233933" stroke="#99edd8" strokeOpacity="0.7" />
    <text x="458" y="176" fill="#99edd8" fontSize="10" fontWeight="700" fontFamily="system-ui, sans-serif">Transactional Undo / Redo</text>
    <text x="458" y="190" fill="#cbd5e1" fontSize="9" fontFamily="system-ui, sans-serif">Ctrl/⌘+Z · Never arms hardware</text>
  </svg>
);

const SvgStageUnits = () => (
  <svg viewBox="0 0 640 230" className="help-svg" role="img" aria-label="Per-unit pose, independent patch, durable ID, and focus precedence hierarchy">
    <rect x="6" y="6" width="628" height="218" rx="12" fill="#0b1019" stroke="#2c3a4c" strokeWidth="1.5" />
    <rect x="22" y="22" width="328" height="186" rx="8" fill="#111827" stroke="#334155" />
    <text x="36" y="44" fill="#99edd8" fontSize="11.5" fontWeight="700" fontFamily="system-ui, sans-serif">PER-UNIT OVERRIDES (HUNG &amp; FLOOR)</text>
    <rect x="44" y="64" width="284" height="12" rx="3" fill="#334155" stroke="#64748b" />
    <circle cx="96" cy="92" r="13" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.5" />
    <text x="96" y="96" textAnchor="middle" fill="#e2e8f0" fontSize="10" fontWeight="700" fontFamily="system-ui, sans-serif">#1</text>
    <text x="96" y="118" textAnchor="middle" fill="#94a3b8" fontSize="9" fontFamily="monospace">U1.001</text>
    <line x1="184" y1="76" x2="212" y2="104" stroke="#38bdf8" strokeDasharray="4 3" strokeWidth="1.5" />
    <circle cx="218" cy="110" r="16" fill="#0f2942" stroke="#38bdf8" strokeWidth="2" />
    <text x="218" y="114" textAnchor="middle" fill="#7dd3fc" fontSize="10.5" fontWeight="800" fontFamily="system-ui, sans-serif">#2</text>
    <rect x="172" y="132" width="156" height="62" rx="6" fill="#0c1929" stroke="#38bdf8" />
    <text x="182" y="149" fill="#7dd3fc" fontSize="9.5" fontWeight="700" fontFamily="monospace">Label: &quot;Key SR&quot;</text>
    <text x="182" y="164" fill="#e2e8f0" fontSize="9" fontFamily="monospace">Patch: U3.001 (indep.)</text>
    <text x="182" y="178" fill="#94a3b8" fontSize="8.5" fontFamily="monospace">UUID &amp; MVR ID preserved</text>
    <circle cx="288" cy="92" r="13" fill="#1e293b" stroke="#94a3b8" strokeWidth="1.5" />
    <text x="288" y="96" textAnchor="middle" fill="#e2e8f0" fontSize="10" fontWeight="700" fontFamily="system-ui, sans-serif">#3</text>
    <text x="288" y="118" textAnchor="middle" fill="#94a3b8" fontSize="9" fontFamily="monospace">U1.033</text>

    <rect x="366" y="22" width="252" height="186" rx="8" fill="#141c28" stroke="#334155" />
    <text x="380" y="44" fill="#ffb454" fontSize="11.5" fontWeight="700" fontFamily="system-ui, sans-serif">FOCUS PRECEDENCE</text>
    {[
      { n: '1', t: 'Explicit Cue Aim', c: '#99edd8', bg: '#1e352f' },
      { n: '2', t: 'Per-Unit Default Mark', c: '#38bdf8', bg: '#122a40' },
      { n: '3', t: 'Desk Movement Fallback', c: '#cbd5e1', bg: '#1e293b' },
    ].map((row, idx) => (
      <g key={row.n} transform={`translate(380, ${58 + idx * 36})`}>
        <rect width="224" height="28" rx="6" fill={row.bg} stroke={row.c} strokeOpacity="0.65" />
        <text x="12" y="18" fill={row.c} fontSize="10.5" fontWeight="700" fontFamily="system-ui, sans-serif">{row.n}. {row.t}</text>
      </g>
    ))}
    <rect x="380" y="168" width="224" height="28" rx="6" fill="#1e293b" stroke="#ffb454" strokeOpacity="0.65" />
    <text x="392" y="186" fill="#ffe1b5" fontSize="9.5" fontWeight="600" fontFamily="system-ui, sans-serif">Stage Designer: Cancel safe · Apply = 1 undo</text>
  </svg>
);

const SvgAudioVideo = () => (
  <svg viewBox="0 0 640 230" className="help-svg" role="img" aria-label="Audio beat sync and LED video wall pipeline diagram">
    <rect x="6" y="6" width="628" height="218" rx="12" fill="#0b1019" stroke="#2c3a4c" strokeWidth="1.5" />
    <rect x="22" y="26" width="166" height="178" rx="8" fill="#141c28" stroke="#334155" />
    <text x="36" y="48" fill="#99edd8" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">AUDIO SOURCES</text>
    {['Signal Tower Track (locked)', 'Synth Demo (free BPM)', 'MP3 / WAV Upload', 'Mic or Computer Audio'].map((s, i) => (
      <g key={s} transform={`translate(34, ${62 + i * 33})`}>
        <rect width="142" height="24" rx="5" fill="#1e293b" stroke="#38bdf8" strokeOpacity="0.45" />
        <text x="8" y="15.5" fill="#e2e8f0" fontSize="9" fontFamily="system-ui, sans-serif">{s}</text>
      </g>
    ))}
    <path d="M194 115 L224 115 M218 109 L225 115 L218 121" stroke="#99edd8" strokeWidth="2.5" fill="none" strokeLinecap="round" />

    <rect x="232" y="42" width="156" height="146" rx="8" fill="#142230" stroke="#38bdf8" strokeWidth="1.5" />
    <text x="310" y="66" textAnchor="middle" fill="#7dd3fc" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">TEMPO &amp; BEAT GRID</text>
    {[22, 40, 56, 32, 62, 46, 28, 52, 36].map((h, i) => (
      <rect key={i} x={252 + i * 13} y={136 - h} width="8" height={h} rx="2" fill={i % 2 === 0 ? '#38bdf8' : '#99edd8'} />
    ))}
    <text x="310" y="158" textAnchor="middle" fill="#e2e8f0" fontSize="9.5" fontFamily="monospace">Tap (T) · ½× / 2×</text>
    <text x="310" y="174" textAnchor="middle" fill="#94a3b8" fontSize="8.8" fontFamily="system-ui, sans-serif">Active on synth / file / live</text>

    <path d="M394 115 L424 115 M418 109 L425 115 L418 121" stroke="#38bdf8" strokeWidth="2.5" fill="none" strokeLinecap="round" />

    <rect x="432" y="26" width="186" height="178" rx="8" fill="#141c28" stroke="#334155" />
    <text x="446" y="48" fill="#ffb454" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">DRIVES LIVE STAGE</text>
    <rect x="446" y="62" width="158" height="38" rx="6" fill="#1e293b" stroke="#38bdf8" strokeOpacity="0.55" />
    <text x="456" y="79" fill="#bae6fd" fontSize="10" fontWeight="700" fontFamily="system-ui, sans-serif">Audio-Reactive Beams</text>
    <text x="456" y="93" fill="#cbd5e1" fontSize="8.8" fontFamily="system-ui, sans-serif">Bass / mid / high fixtures</text>

    <rect x="446" y="108" width="158" height="38" rx="6" fill="#1e293b" stroke="#99edd8" strokeOpacity="0.55" />
    <text x="456" y="125" fill="#99edd8" fontSize="10" fontWeight="700" fontFamily="system-ui, sans-serif">Dancing Crowd Settings</text>
    <text x="456" y="139" fill="#cbd5e1" fontSize="8.8" fontFamily="system-ui, sans-serif">Density &amp; character variety</text>

    <rect x="446" y="154" width="158" height="38" rx="6" fill="#1e293b" stroke="#ffb454" strokeOpacity="0.55" />
    <text x="456" y="171" fill="#ffe1b5" fontSize="10" fontWeight="700" fontFamily="system-ui, sans-serif">Main &amp; Side LED Walls</text>
    <text x="456" y="185" fill="#cbd5e1" fontSize="8.8" fontFamily="system-ui, sans-serif">Video · Image · Live screen</text>
  </svg>
);

const SvgControllers = () => (
  <svg viewBox="0 0 640 230" className="help-svg" role="img" aria-label="APC40 mkII lights and Resolume video routing plus gamepad orbit control diagram">
    <rect x="6" y="6" width="628" height="218" rx="12" fill="#0b1019" stroke="#2c3a4c" strokeWidth="1.5" />
    <rect x="22" y="22" width="236" height="186" rx="8" fill="#141c28" stroke="#475569" strokeWidth="1.5" />
    <text x="36" y="44" fill="#f8fafc" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">APC40 mkII / WEB MIDI</text>
    {Array.from({ length: 15 }, (_, idx) => {
      const r = Math.floor(idx / 5);
      const c = idx % 5;
      const isBlue = r === 0 && c === 4;
      return (
        <rect
          key={idx}
          x={36 + c * 30}
          y={56 + r * 22}
          width="24"
          height="16"
          rx="3"
          fill={isBlue ? '#0ea5e9' : (r === 1 ? '#233933' : '#1e293b')}
          stroke={isBlue ? '#7dd3fc' : '#475569'}
        />
      );
    })}
    <text x="192" y="68" fill="#7dd3fc" fontSize="8.5" fontWeight="700" fontFamily="system-ui, sans-serif">Video</text>
    <text x="192" y="80" fill="#7dd3fc" fontSize="8.5" fontWeight="700" fontFamily="system-ui, sans-serif">Page</text>
    {Array.from({ length: 8 }, (_, i) => (
      <g key={i} transform={`translate(${36 + i * 22}, 130)`}>
        <rect x="4" y="0" width="4" height="44" rx="2" fill="#0f172a" />
        <rect x="0" y={12 + (i % 3) * 8} width="12" height="7" rx="2" fill={i === 7 ? '#f87171' : '#99edd8'} />
      </g>
    ))}
    <text x="36" y="194" fill="#94a3b8" fontSize="9" fontFamily="system-ui, sans-serif">HTTPS Web MIDI · Ring LED feedback</text>

    <path d="M266 78 L322 60" stroke="#38bdf8" strokeWidth="2.5" fill="none" />
    <path d="M266 116 L322 116" stroke="#99edd8" strokeWidth="2.5" fill="none" />
    <path d="M266 156 L322 174" stroke="#f87171" strokeWidth="2.5" fill="none" />

    <rect x="330" y="24" width="288" height="54" rx="8" fill="#0c2438" stroke="#38bdf8" />
    <text x="344" y="45" fill="#7dd3fc" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">VIDEO PAGE → RESOLUME MIDI</text>
    <text x="344" y="63" fill="#cbd5e1" fontSize="9.5" fontFamily="system-ui, sans-serif">Clips, scenes &amp; 8 faders via loopMIDI / IAC (twin guard)</text>

    <rect x="330" y="88" width="288" height="54" rx="8" fill="#162e29" stroke="#99edd8" />
    <text x="344" y="109" fill="#99edd8" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">LIGHTS PAGE + GAMEPAD (XBOX / PS)</text>
    <text x="344" y="127" fill="#cbd5e1" fontSize="9.5" fontFamily="system-ui, sans-serif">Cues, color bumps, dimmers &amp; analog camera orbit</text>

    <rect x="330" y="152" width="288" height="54" rx="8" fill="#35151d" stroke="#f87171" />
    <text x="344" y="173" fill="#fecaca" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">MASTER / CLEAR / BLACKOUT = LIGHTS ONLY</text>
    <text x="344" y="191" fill="#fca5a5" fontSize="9.5" fontFamily="system-ui, sans-serif">Video page never redirects lighting kill authority</text>
  </svg>
);

const SvgDmxProtocols = () => (
  <svg viewBox="0 0 640 230" className="help-svg" role="img" aria-label="Desktop Art-Net and sACN receive preview architecture with output interlock">
    <rect x="6" y="6" width="628" height="218" rx="12" fill="#0b1019" stroke="#2c3a4c" strokeWidth="1.5" />
    <rect x="22" y="34" width="154" height="162" rx="8" fill="#141c28" stroke="#475569" />
    <text x="99" y="58" textAnchor="middle" fill="#f8fafc" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">DESKTOP RX</text>
    <rect x="36" y="74" width="126" height="44" rx="6" fill="#1e293b" stroke="#38bdf8" />
    <text x="99" y="93" textAnchor="middle" fill="#7dd3fc" fontSize="10" fontWeight="700" fontFamily="system-ui, sans-serif">Art-Net 4 (UDP 6454)</text>
    <text x="99" y="108" textAnchor="middle" fill="#cbd5e1" fontSize="8.8" fontFamily="system-ui, sans-serif">Pinned IPv4 · 3.0s timeout</text>
    <rect x="36" y="130" width="126" height="50" rx="6" fill="#1e293b" stroke="#99edd8" />
    <text x="99" y="149" textAnchor="middle" fill="#99edd8" fontSize="10" fontWeight="700" fontFamily="system-ui, sans-serif">sACN E1.31 (UDP 5568)</text>
    <text x="99" y="164" textAnchor="middle" fill="#cbd5e1" fontSize="8.3" fontFamily="system-ui, sans-serif">Top Priority · HTP Ties · 2.5s</text>

    <path d="M182 115 L218 115 M212 109 L219 115 L212 121" stroke="#99edd8" strokeWidth="2.5" fill="none" />

    <rect x="226" y="34" width="184" height="162" rx="8" fill="#1f1a12" stroke="#ffb454" strokeWidth="1.5" />
    <text x="318" y="58" textAnchor="middle" fill="#ffb454" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">OUTPUT INTERLOCK</text>
    <text x="318" y="80" textAnchor="middle" fill="#fde68a" fontSize="9.5" fontFamily="system-ui, sans-serif">Mutually Exclusive Leases:</text>
    <rect x="242" y="92" width="152" height="24" rx="4" fill="#233933" stroke="#99edd8" />
    <text x="318" y="108" textAnchor="middle" fill="#99edd8" fontSize="9.5" fontWeight="700" fontFamily="system-ui, sans-serif">External RX Preview (0 TX)</text>
    <rect x="242" y="124" width="152" height="24" rx="4" fill="#262a33" stroke="#64748b" />
    <text x="318" y="140" textAnchor="middle" fill="#cbd5e1" fontSize="9.5" fontFamily="system-ui, sans-serif">Physical DMX TX (Stopped)</text>
    <rect x="242" y="156" width="152" height="24" rx="4" fill="#262a33" stroke="#64748b" />
    <text x="318" y="172" textAnchor="middle" fill="#cbd5e1" fontSize="9.5" fontFamily="system-ui, sans-serif">Desktop AI Bridge (Off)</text>

    <path d="M416 115 L452 115 M446 109 L453 115 L446 121" stroke="#38bdf8" strokeWidth="2.5" fill="none" />

    <rect x="460" y="34" width="158" height="162" rx="8" fill="#141c28" stroke="#38bdf8" />
    <text x="539" y="58" textAnchor="middle" fill="#7dd3fc" fontSize="11" fontWeight="700" fontFamily="system-ui, sans-serif">3D SCENE &amp; MONITOR</text>
    <text x="539" y="84" textAnchor="middle" fill="#e2e8f0" fontSize="9.5" fontFamily="system-ui, sans-serif">16 Logical Universes</text>
    <text x="539" y="104" textAnchor="middle" fill="#99edd8" fontSize="9.5" fontFamily="monospace">Desk vs External Levels</text>
    <text x="539" y="128" textAnchor="middle" fill="#cbd5e1" fontSize="9" fontFamily="system-ui, sans-serif">Supported dimmer subset</text>
    <text x="539" y="146" textAnchor="middle" fill="#cbd5e1" fontSize="9" fontFamily="system-ui, sans-serif">Ephemeral — never alters</text>
    <text x="539" y="162" textAnchor="middle" fill="#cbd5e1" fontSize="9" fontFamily="system-ui, sans-serif">saved cues or patch</text>
  </svg>
);

const SvgInterchange = () => (
  <svg viewBox="0 0 640 230" className="help-svg" role="img" aria-label="Show file, MVR, DXF, GLB, paperwork, and preflight interchange diagram">
    <rect x="6" y="6" width="628" height="218" rx="12" fill="#0b1019" stroke="#2c3a4c" strokeWidth="1.5" />
    <rect x="220" y="68" width="200" height="94" rx="12" fill="#142230" stroke="#99edd8" strokeWidth="2" />
    <text x="320" y="98" textAnchor="middle" fill="#f8fafc" fontSize="13" fontWeight="800" fontFamily="system-ui, sans-serif">SHOW DOCUMENT</text>
    <text x="320" y="118" textAnchor="middle" fill="#99edd8" fontSize="10" fontFamily="monospace">.stageforge.show.json</text>
    <text x="320" y="136" textAnchor="middle" fill="#7dd3fc" fontSize="10" fontFamily="monospace">.stageforge.zip (Bundle)</text>
    <text x="320" y="152" textAnchor="middle" fill="#94a3b8" fontSize="8.8" fontFamily="system-ui, sans-serif">Show files → Open in viewer…</text>

    {[
      { y: 26, t: 'MVR Round-Trip', s: 'Preflight · Pose · UUIDs' },
      { y: 92, t: 'DXF CAD Plan', s: '2D Truss · Fixtures · Walls' },
      { y: 158, t: '3D Stage GLB', s: 'Clean stage-only export' },
    ].map((item) => (
      <g key={item.t}>
        <rect x="22" y={item.y} width="166" height="48" rx="7" fill="#141c28" stroke="#38bdf8" strokeOpacity="0.65" />
        <text x="34" y={item.y + 20} fill="#7dd3fc" fontSize="10.5" fontWeight="700" fontFamily="system-ui, sans-serif">{item.t}</text>
        <text x="34" y={item.y + 36} fill="#cbd5e1" fontSize="9" fontFamily="system-ui, sans-serif">{item.s}</text>
        <line x1="188" y1={item.y + 24} x2="220" y2="115" stroke="#38bdf8" strokeOpacity="0.6" strokeWidth="1.5" />
      </g>
    ))}

    {[
      { y: 26, t: 'Paperwork & CSV', s: 'Patch · Plot · Print Book' },
      { y: 92, t: 'Rigging & Power', s: 'Load & Circuit Guidance' },
      { y: 158, t: 'Measure & Pre-Flight', s: 'Clearances & Safety Gate' },
    ].map((item) => (
      <g key={item.t}>
        <rect x="452" y={item.y} width="166" height="48" rx="7" fill="#141c28" stroke="#ffb454" strokeOpacity="0.65" />
        <text x="464" y={item.y + 20} fill="#ffe1b5" fontSize="10.5" fontWeight="700" fontFamily="system-ui, sans-serif">{item.t}</text>
        <text x="464" y={item.y + 36} fill="#cbd5e1" fontSize="9" fontFamily="system-ui, sans-serif">{item.s}</text>
        <line x1="420" y1="115" x2="452" y2={item.y + 24} stroke="#ffb454" strokeOpacity="0.6" strokeWidth="1.5" />
      </g>
    ))}
  </svg>
);

const SvgShortcutsDevices = () => (
  <svg viewBox="0 0 640 230" className="help-svg" role="img" aria-label="Keyboard shortcuts, warm phone pacing, and WebXR audience mode diagram">
    <rect x="6" y="6" width="628" height="218" rx="12" fill="#0b1019" stroke="#2c3a4c" strokeWidth="1.5" />
    <rect x="22" y="22" width="356" height="186" rx="8" fill="#141c28" stroke="#334155" />
    <text x="36" y="44" fill="#99edd8" fontSize="11.5" fontWeight="700" fontFamily="system-ui, sans-serif">ESSENTIAL KEYBOARD SHORTCUTS</text>
    {[
      { k: 'H', d: 'Cinema / Desk' },
      { k: '1–7', d: 'Camera Views' },
      { k: 'M', d: 'Measure HUD' },
      { k: 'T', d: 'Tap Tempo' },
      { k: 'Ctrl/⌘+Z', d: 'Undo Edit' },
      { k: 'Ctrl/⌘+⇧Z / Y', d: 'Redo Edit' },
    ].map((item, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = 36 + col * 168;
      const y = 60 + row * 46;
      return (
        <g key={item.k} transform={`translate(${x}, ${y})`}>
          <rect width="84" height="32" rx="6" fill="#0f172a" stroke="#38bdf8" strokeWidth="1.5" />
          <text x="42" y="20" textAnchor="middle" fill="#f8fafc" fontSize="9.5" fontWeight="800" fontFamily="monospace">{item.k}</text>
          <text x="92" y="20" fill="#cbd5e1" fontSize="9.5" fontFamily="system-ui, sans-serif">{item.d}</text>
        </g>
      );
    })}

    <rect x="394" y="22" width="224" height="186" rx="8" fill="#141c28" stroke="#334155" />
    <text x="408" y="44" fill="#38bdf8" fontSize="11.5" fontWeight="700" fontFamily="system-ui, sans-serif">DISPLAY &amp; DEVICES</text>
    <rect x="408" y="58" width="196" height="44" rx="6" fill="#1e293b" stroke="#99edd8" strokeOpacity="0.6" />
    <text x="418" y="76" fill="#99edd8" fontSize="10" fontWeight="700" fontFamily="system-ui, sans-serif">Warm-Phone Frame Pacing</text>
    <text x="418" y="91" fill="#cbd5e1" fontSize="8.8" fontFamily="system-ui, sans-serif">Adaptive steady 30fps · Exact audio</text>

    <rect x="408" y="110" width="196" height="42" rx="6" fill="#1e293b" stroke="#38bdf8" strokeOpacity="0.6" />
    <text x="418" y="128" fill="#7dd3fc" fontSize="10" fontWeight="700" fontFamily="system-ui, sans-serif">WebXR Audience View</text>
    <text x="418" y="142" fill="#cbd5e1" fontSize="8.8" fontFamily="system-ui, sans-serif">Opt-in headset walk-in · Near fade</text>

    <rect x="408" y="160" width="196" height="36" rx="6" fill="#1e293b" stroke="#ffb454" strokeOpacity="0.6" />
    <text x="418" y="176" fill="#ffe1b5" fontSize="9.2" fontWeight="700" fontFamily="system-ui, sans-serif">Display &amp; Safety Settings</text>
    <text x="418" y="189" fill="#cbd5e1" fontSize="8.5" fontFamily="system-ui, sans-serif">Reduced effects · Flash ceiling</text>
  </svg>
);

const TUTORIAL_CHAPTERS: TutorialChapter[] = [
  {
    id: 'overview',
    shortTitle: '1. Full Overview',
    title: 'Full Capabilities & Signal Flow Overview',
    tagline: 'See how live inputs, the 3D engine, timelines, and production exports connect — select any card below to jump straight to its chapter.',
    icon: <Compass size={16} aria-hidden="true" />,
    illustrationLabel: 'Interactive animated overview of StageForge 3D components and interfaces',
    renderIllustration: ({ onJumpChapter, motionPaused, onToggleMotion }) => (
      <SystemOverviewDiagram
        onJumpChapter={onJumpChapter}
        motionPaused={motionPaused}
        onToggleMotion={onToggleMotion}
      />
    ),
    steps: [
      {
        title: 'Launch straight into Signal Tower',
        detail: 'Desktop opens on the full workstation desk (press H to toggle Cinema mode); phones open in clean Cinema mode (tap Show desk or press H). Hit Play demo to launch the built-in show track, volumetric beams, lasers, LED walls, and beat-synced crowd.',
      },
      {
        title: 'Live Inputs & Console Interfaces',
        detail: 'Drive the stage with uploaded MP3/WAV audio, mic or computer audio, APC40 mkII / Web MIDI (with Resolume Video forwarding), standard gamepads, or desktop Art-Net 4 and IPv4 unicast sACN receive preview.',
      },
      {
        title: 'Authoring, Cues & Safety Core',
        detail: 'Design venues in Stage Designer, edit individual fixture poses, patches, labels, and focus marks across 16 universes, program cues and takes, and rely on transactional Undo/Redo, the ≤3 flashes/s preview limiter, and output interlocks.',
      },
      {
        title: 'CAD, Interchange & Production Outputs',
        detail: 'Export Show JSON, portable bundles, MVR round-trips, 2D DXF plans, stage-only 3D GLBs, multi-sheet printable paperwork, rigging/power load guidance, read-only Pitch Viewer (Show files → Open in viewer…), and WebXR audience walkthroughs.',
      },
    ],
    proTip: 'Select any capability card in the architecture map above to jump straight to its chapter, or press Next to walk through StageForge step by step.',
  },
  {
    id: 'desk-cues',
    shortTitle: '2. Desk & Cues',
    title: 'Lighting Desk, Cues & Live Effects',
    tagline: 'Program cues with fades, shape moving heads and lasers, and keep kill switches ready.',
    icon: <Sparkles size={16} aria-hidden="true" />,
    illustrationLabel: 'Cue stack and live desk diagram',
    renderIllustration: () => <SvgDeskCues />,
    steps: [
      {
        title: 'Cues tab & Edit cue list',
        detail: 'Fire cues with GO, capture your current look with Store cue, or open Edit cue list to adjust cue order, names, blackout flags, fade/follow timing, and video start time.',
      },
      {
        title: 'Lights, Lasers & Motors & FX tabs',
        detail: 'Adjust dimmers, beam colors, optics/prism/gobos, and focus targets under Lights; tune procedural or imported ILDA (.ild) projectors under Lasers; animate kinetic chain trusses and haze under Motors & FX.',
      },
      {
        title: 'Master Blackout & preview flash limiter',
        detail: 'Master Blackout darkens the stage immediately and overrides cues, bumps, and external previews. The preview flash limiter defaults to ≤3 flashes/s (and can be overridden for the session in Display and safety settings).',
      },
      {
        title: 'Transactional Undo & Redo',
        detail: 'Every rig, stage, patch, cue, take, and structural import edit shares one per-show history (Ctrl/⌘+Z to Undo, Ctrl/⌘+Shift+Z or Ctrl/⌘+Y to Redo). Restoring history updates dependent wall cues and durable IDs atomically and never arms hardware.',
      },
    ],
    proTip: 'Typing inside any text box automatically routes Ctrl/⌘+Z and Redo shortcuts to native text editing instead of rolling back your show document.',
  },
  {
    id: 'stage-units',
    shortTitle: '3. Stage & Units',
    title: 'Stage Designer & Per-Unit Rig Authoring',
    tagline: 'Author custom venues, move or repatch individual fixtures, and preserve durable IDs.',
    icon: <Wrench size={16} aria-hidden="true" />,
    illustrationLabel: 'Per-unit override and focus precedence diagram',
    renderIllustration: () => <SvgStageUnits />,
    steps: [
      {
        title: 'Design stage (draft-safe workspace)',
        detail: 'Open Design stage to lay out decks, truss pods, speaker hangs, scenic props, and secondary LED screens. Stage Designer keeps its own draft undo stack: Cancel leaves your show untouched, while Apply commits a single document edit.',
      },
      {
        title: 'Rig builder & Venue presets',
        detail: 'Switch between Arena, Theatre, Club, Warehouse, Festival, and Signal Tower rigs, adjust LED wall cabinet arrays, configure crowd density/variety, and add or remove hung and floor fixture groups.',
      },
      {
        title: 'Edit individual fixture units',
        detail: 'Expand Edit fixture units in Rig Builder or Stage Designer to move (X/Y/Z), rotate (yaw), assign an independent DMX universe/address, set a custom label, or pick a default focus mark per unit.',
      },
      {
        title: 'Durable IDs & focus precedence',
        detail: 'Renaming a unit keeps its immutable UUID and original MVR FixtureID intact. Moving heads aim by strict priority: explicit Cue focus first, then Per-Unit default focus, then Desk fallback.',
      },
    ],
    proTip: 'Deleting and recreating a fixture or laser projector always mints a fresh durable ID and retires the old one, so retired laser settings never leak onto replacement gear.',
  },
  {
    id: 'audio-video',
    shortTitle: '4. Audio & LED',
    title: 'Live Audio, Beat Sync & LED Video Walls',
    tagline: 'Lock lighting and the crowd to any track, mic, or computer audio and drive live LED walls.',
    icon: <Music2 size={16} aria-hidden="true" />,
    illustrationLabel: 'Audio tempo and LED wall pipeline diagram',
    renderIllustration: () => <SvgAudioVideo />,
    steps: [
      {
        title: 'Choose your audio source',
        detail: 'Open Audio settings in the Top Bar to play the Signal Tower demo track, run the built-in synth demo, upload a local MP3/WAV, listen to your microphone, or follow Computer audio (never recorded).',
      },
      {
        title: 'Lock the tempo & beat grid',
        detail: 'On the synth demo, uploaded tracks, or live audio, use Tap tempo (key T), ½× / 2× scaling, Live BPM tracking, or beat-grid nudge (±10/50 ms) and Downbeat. (These stay locked on the Signal Tower demo track, which follows its authored beat map.)',
      },
      {
        title: 'Drop media onto LED walls & secondary screens',
        detail: 'Load images, videos, or live window/screen shares onto the main LED wall, wings, or secondary screens, and trigger screen media changes directly from show cues and timeline takes.',
      },
      {
        title: 'Customize the saved crowd',
        detail: 'Adjust crowd density, zone shares, and character variety in Rig Builder; your crowd preferences save right inside the show file and react to the beat when music plays.',
      },
    ],
    proTip: 'On the built-in Signal Tower demo track, jump directly between song sections using Prev section / Next section in Audio settings.',
  },
  {
    id: 'controllers',
    shortTitle: '5. MIDI & Resolume',
    title: 'APC40 mkII, Web MIDI, Resolume & Gamepads',
    tagline: 'Run shows hands-on with hardware faders, forward video clips to Resolume, or orbit cameras with a gamepad.',
    icon: <Gamepad2 size={16} aria-hidden="true" />,
    illustrationLabel: 'APC40 lights vs Resolume video routing diagram',
    renderIllustration: () => <SvgControllers />,
    steps: [
      {
        title: 'Connect an APC40 mkII or Web MIDI controller',
        detail: 'Open the APC40 performance bar in Chrome or Edge over HTTPS (or the desktop app) to link your USB MIDI surface with bidirectional ring LED and pad feedback.',
      },
      {
        title: 'Forward to Resolume with the Video page toggle',
        detail: 'Select a virtual MIDI output (loopMIDI on Windows / IAC Driver on macOS) to forward the clip grid, scenes, and 8 faders to Resolume using the fixed virtual map. A loopback twin guard prevents port self-loops.',
      },
      {
        title: 'Lights-only Master, Clear & Blackout',
        detail: 'Even when the blue Video page is active for Resolume, Master dimmer, Clear, and Blackout remain routed strictly to Lights-only so the Video page never hijacks lighting kill controls.',
      },
      {
        title: 'Plug in any Xbox, PlayStation, or generic gamepad',
        detail: 'Standard browser gamepads work out of the box for smooth analog camera orbit, cue stepping, master dimmer, and momentary effects—open the Controller guide pill in the corner for your live button map.',
      },
    ],
    proTip: 'Inside Controller Presets you can also target individual controls to Lights, Resolume, or Both for hybrid LD + VJ shows.',
  },
  {
    id: 'dmx-protocols',
    shortTitle: '6. DMX & sACN',
    title: 'DMX Patch, Art-Net & sACN Console Preview',
    tagline: 'Inspect 16 logical universes and preview incoming desktop Art-Net or sACN dimmers safely.',
    icon: <Radio size={16} aria-hidden="true" />,
    illustrationLabel: 'Desktop Art-Net and sACN receive preview diagram',
    renderIllustration: () => <SvgDmxProtocols />,
    steps: [
      {
        title: 'Inspect all 16 logical universes (U1–U16)',
        detail: 'Open DMX monitor from the Top Bar to view per-unit occupancy, live 0–255 channel readouts, conflicts, and overflow diagnostics across universes 1 through 16.',
      },
      {
        title: 'Desktop Art-Net vs IPv4 unicast sACN receive',
        detail: 'In the Electron desktop app, preview supported dimmer channels via Art-Net 4 (UDP 6454, pinned single IPv4 sender, 3.0s stale timeout) or IPv4 unicast sACN E1.31 (UDP 5568, highest universe priority 0–200, per-slot HTP merge on ties, 2.5s expiry).',
      },
      {
        title: 'Separate Level Source & Clock Owner',
        detail: 'Switch between Desk and External Levels independently of Clock Owner (Master / Chase / Caller). Incoming console bytes stay strictly ephemeral and never overwrite saved cues, undo history, or patch.',
      },
      {
        title: 'Strict zero-TX safety interlock',
        detail: 'External preview, desktop AI bridge, and physical lighting output are mutually exclusive across all windows. Real physical lighting output stays disarmed until you pass pre-flight and explicitly arm.',
      },
    ],
    proTip: 'The web demo at github.io is a browser sandbox (no UDP sockets). Use the desktop Electron app whenever you want local Art-Net or sACN receive preview.',
  },
  {
    id: 'files-paperwork',
    shortTitle: '7. MVR & Paperwork',
    title: 'Show Files, MVR, DXF, Paperwork & Pre-Flight',
    tagline: 'Move rigs between tools, check loads and clearances, and print production books.',
    icon: <FileSpreadsheet size={16} aria-hidden="true" />,
    illustrationLabel: 'Show file and interchange hub diagram',
    renderIllustration: () => <SvgInterchange />,
    steps: [
      {
        title: 'Save Show JSON or Portable Bundles',
        detail: 'Open Show files to save lightweight Show JSON (.stageforge.show.json) or self-contained Show Bundles (.stageforge.zip) with linked audio and wall media hashes.',
      },
      {
        title: 'MVR, DXF CAD & 3D Stage GLB',
        detail: 'Import MVR files through the interactive Pre-Flight review dialog (preserving fixture UUIDs, poses, and foreign FocusPoint nodes), export 2D DXF plans for CAD, or export clean stage-only 3D GLBs (excluding audience preview meshes).',
      },
      {
        title: 'Gear, Rigging, Paperwork & Cost',
        detail: 'Open Gear & cost in the Top Bar for four production tabs: Equipment Inventory, Rigging & Power load guidance, Multi-Sheet Paperwork (patch, 2D plot plan, print book & CSV), and Cost/Crew estimates.',
      },
      {
        title: 'Measure overlay (M), Pre-Flight & Pitch Viewer',
        detail: 'Press M to toggle real-time throw, illuminance, and safety-clearance readouts, click the Pre-flight badge to inspect warnings, or use Show files → Open in viewer… for read-only client walkthroughs.',
      },
    ],
    proTip: 'Rigging load, truss reaction, and electrical numbers are planning guidance only—always have real-world rigging and power verified by qualified professionals.',
  },
  {
    id: 'shortcuts-devices',
    shortTitle: '8. Keys & XR',
    title: 'Keyboard Shortcuts, Display Settings & WebXR',
    tagline: 'Work faster with hotkeys, tune graphics for any device, or step onto the floor in VR.',
    icon: <Keyboard size={16} aria-hidden="true" />,
    illustrationLabel: 'Keyboard shortcuts and device settings diagram',
    renderIllustration: () => <SvgShortcutsDevices />,
    steps: [
      {
        title: 'Core hotkeys at a glance',
        detail: 'H toggles Cinema mode and the full Desk · 1–7 select Camera presets · M toggles Measure overlay · T taps tempo (when unlocked) · Ctrl/⌘+Z undoes · Ctrl/⌘+Shift+Z or Ctrl/⌘+Y redoes · Esc closes open dialogs.',
      },
      {
        title: 'Display and safety settings',
        detail: 'Click Display and safety settings in the Top Bar to adjust render quality, detailed human crowd rendering, reduced effects, session flash-limiter opt-in, and Phone frame rate pacing (Auto vs Always full rate).',
      },
      {
        title: 'Step into the audience with WebXR',
        detail: 'In supported VR headset browsers, enable WebXR in Display and safety settings to stand on the venue floor with per-eye near-eye beam fade—strictly browser-local and never saved into show files.',
      },
      {
        title: 'Open source (MIT) & offline-friendly',
        detail: 'StageForge runs entirely locally in your browser or desktop app with zero account walls, zero cloud lock-in, and zero telemetry.',
      },
    ],
    proTip: 'You can reopen this illustrated guide anytime from the ? Help button in Cinema mode or at the right end of the Top Bar.',
  },
];

export interface HelpTutorialModalProps {
  onClose: () => void;
}

export const HelpTutorialModal: React.FC<HelpTutorialModalProps> = ({ onClose }) => {
  const [activeIndex, setActiveIndex] = useState(0);
  const [motionPaused, setMotionPaused] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const chapter = TUTORIAL_CHAPTERS[activeIndex];
  const isFirst = activeIndex === 0;
  const isLast = activeIndex === TUTORIAL_CHAPTERS.length - 1;

  useEffect(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeButtonRef.current?.focus();
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const focusables = getVisibleFocusables(dialogRef.current);
        if (!focusables.length) return;
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        if (!active || !dialogRef.current.contains(active)) {
          e.preventDefault();
          (e.shiftKey ? last : first).focus();
        } else if (e.shiftKey && active === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && active === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      previousFocusRef.current?.focus();
    };
  }, []);

  const selectChapter = (nextIndex: number, focusHeading = false) => {
    const clamped = Math.max(0, Math.min(TUTORIAL_CHAPTERS.length - 1, nextIndex));
    setActiveIndex(clamped);
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    if (focusHeading) {
      requestAnimationFrame(() => headingRef.current?.focus());
    }
  };

  return (
    <div
      className="help-modal-backdrop"
      role="presentation"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        className="help-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="help-tutorial-title"
      >
        <header className="help-modal-header">
          <div className="help-modal-brand">
            <BookOpen size={18} aria-hidden="true" />
            <div>
              <h2 id="help-tutorial-title">StageForge 3D · Illustrated Guide</h2>
              <p>Complete walkthrough of lighting, staging, audio, MIDI, DMX &amp; interchange</p>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="help-close-btn"
            aria-label="Close help"
            onClick={onClose}
          >
            <X size={16} aria-hidden="true" />
            <span>Close</span>
          </button>
        </header>

        <div className="help-modal-layout">
          <nav className="help-chapter-nav" aria-label="Tutorial chapters">
            {TUTORIAL_CHAPTERS.map((item, idx) => {
              const active = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`help-chapter-btn ${active ? 'is-active' : ''}`}
                  aria-current={active ? 'step' : undefined}
                  onClick={() => selectChapter(idx)}
                >
                  {item.icon}
                  <span>{item.shortTitle}</span>
                </button>
              );
            })}
          </nav>

          <article ref={bodyRef} className="help-chapter-body" aria-live="polite">
            <div className="help-chapter-heading">
              <span className="help-step-pill">Chapter {activeIndex + 1} of {TUTORIAL_CHAPTERS.length}</span>
              <h3 ref={headingRef} tabIndex={-1}>{chapter.title}</h3>
              <p>{chapter.tagline}</p>
            </div>

            <figure className="help-figure" aria-label={chapter.illustrationLabel}>
              {chapter.renderIllustration({
                onJumpChapter: (idx) => selectChapter(idx, true),
                motionPaused,
                onToggleMotion: () => setMotionPaused((v) => !v),
              })}
            </figure>

            <ol className="help-steps">
              {chapter.steps.map((step, idx) => (
                <li key={step.title} className="help-step-card">
                  <span className="help-step-num" aria-hidden="true">{idx + 1}</span>
                  <div>
                    <h4>{step.title}</h4>
                    <p>{step.detail}</p>
                  </div>
                </li>
              ))}
            </ol>

            <aside className="help-pro-tip">
              <CircleHelp size={16} aria-hidden="true" />
              <p><strong>Tip:</strong> {chapter.proTip}</p>
            </aside>
          </article>
        </div>

        <footer className="help-modal-footer">
          <button
            type="button"
            className="help-nav-btn"
            disabled={isFirst}
            onClick={() => selectChapter(activeIndex - 1)}
          >
            <ChevronLeft size={16} aria-hidden="true" /> Previous
          </button>
          <span className="help-footer-progress">
            {activeIndex + 1} / {TUTORIAL_CHAPTERS.length} · {chapter.shortTitle}
          </span>
          {isLast ? (
            <button type="button" className="help-nav-btn is-primary" onClick={onClose}>
              Done
            </button>
          ) : (
            <button
              type="button"
              className="help-nav-btn is-primary"
              onClick={() => selectChapter(activeIndex + 1)}
            >
              Next <ChevronRight size={16} aria-hidden="true" />
            </button>
          )}
        </footer>
      </div>
    </div>
  );
};
