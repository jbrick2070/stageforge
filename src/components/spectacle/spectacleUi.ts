/**
 * Shared Tailwind dark-glass class vocabulary for the lazy Spectacle tab (F1 builder + F2–F5 editors), aligned
 * with StageForge's production console (`BottomConsole`, `CameraTrackPanel`, `RigBuilderDrawer`).
 * Lazy only (never imported from a startup module) and strictly reuses existing Tailwind utilities (`0 B` startup CSS).
 */
export const SPECTACLE_UI = Object.freeze({
  root: 'flex flex-col gap-2 p-2 text-[11px] text-zinc-300',
  banner:
    'rounded border border-amber-400/70 bg-amber-500/20 px-2 py-0.5 text-center font-mono-tech text-[10px] font-semibold uppercase tracking-wider text-amber-100',
  row: 'flex flex-wrap items-center gap-1.5',
  cols: 'grid grid-cols-1 md:grid-cols-2 gap-2',
  card: 'min-w-0 rounded-lg border border-white/10 bg-black/40 p-2',
  cardActive: 'min-w-0 rounded-lg border border-amber-400/70 bg-black/45 p-2',
  head: 'mb-1 font-mono-tech text-[10px] uppercase tracking-wider text-zinc-400',
  btn:
    'inline-flex items-center gap-1 rounded border border-white/15 bg-white/5 hover:bg-white/15 px-2 py-0.5 font-mono-tech text-[10px] text-zinc-200 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
  btnPrimary:
    'inline-flex items-center gap-1 rounded border border-cyan-400/50 bg-cyan-500/15 hover:bg-cyan-500/30 px-2 py-0.5 font-mono-tech text-[10px] font-semibold text-cyan-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
  btnDanger:
    'inline-flex items-center gap-1 rounded border border-white/15 bg-white/5 hover:bg-rose-500/25 hover:text-rose-200 px-2 py-0.5 font-mono-tech text-[10px] text-zinc-300 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
  btnOn:
    'inline-flex items-center gap-1 rounded border border-amber-400/70 bg-amber-500/20 px-2 py-0.5 font-mono-tech text-[10px] font-semibold text-amber-100 cursor-pointer',
  amber:
    'inline-flex items-center gap-1 rounded border border-amber-400/70 bg-amber-500/20 hover:bg-amber-500/35 px-2.5 py-0.5 font-mono-tech text-[10px] font-semibold text-amber-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
  item: 'flex w-full items-center gap-1.5 truncate rounded border border-transparent px-1.5 py-0.5 text-left hover:bg-white/5 cursor-pointer',
  itemOn: 'flex w-full items-center gap-1.5 truncate rounded border border-amber-400/70 bg-amber-500/20 px-1.5 py-0.5 text-left text-amber-100 cursor-pointer',
  num: 'w-16 rounded border border-white/15 bg-black/70 px-1.5 py-0.5 font-mono-tech text-[11px] text-zinc-100',
  select: 'rounded border border-white/15 bg-black/70 px-1.5 py-0.5 text-[11px] text-zinc-100',
  text: 'w-full rounded border border-white/15 bg-black/70 px-1.5 py-0.5 text-[11px] text-zinc-100',
  label: 'inline-flex items-center gap-1',
  dim: 'text-zinc-400',
  err: 'text-rose-300',
  badge:
    'rounded border border-emerald-400/60 bg-emerald-500/20 px-1.5 py-0.5 font-mono-tech text-[9px] font-semibold uppercase tracking-wider text-emerald-200',
  pill:
    'rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono-tech text-[9px] uppercase tracking-wider text-zinc-300',
});

export type SpectacleUi = typeof SPECTACLE_UI;
