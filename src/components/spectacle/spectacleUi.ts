/**
 * Shared Tailwind dark-glass class vocabulary for the lazy Spectacle tab (F1 builder + F2 editor), matching the
 * `CameraTrackPanel` look. Lazy only (never imported from a startup module).
 */
export const SPECTACLE_UI = Object.freeze({
  root: 'flex flex-col gap-2 p-2 text-[11px] text-zinc-300',
  banner:
    'rounded border border-amber-400/70 bg-amber-500/20 px-2 py-1 text-center font-mono-tech text-[10px] font-semibold uppercase tracking-wider text-amber-100',
  row: 'flex flex-wrap items-center gap-1.5',
  cols: 'grid grid-cols-3 gap-2',
  card: 'min-w-0 rounded-lg border border-white/10 bg-black/40 p-2',
  head: 'mb-1 font-mono-tech text-[10px] uppercase tracking-wider text-zinc-400',
  btn:
    'inline-flex items-center gap-1 rounded border border-cyan-400/40 bg-cyan-500/15 hover:bg-cyan-500/30 px-2 py-0.5 font-mono-tech text-[10px] text-cyan-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
  btnOn:
    'inline-flex items-center gap-1 rounded border border-amber-400/70 bg-amber-500/25 px-2 py-0.5 font-mono-tech text-[10px] font-semibold text-amber-100 cursor-pointer',
  amber:
    'inline-flex items-center gap-1 rounded border border-amber-400/70 bg-amber-500/20 hover:bg-amber-500/35 px-2.5 py-1 font-mono-tech text-[10px] font-semibold text-amber-100 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed',
  item: 'block w-full truncate rounded border border-transparent px-1 py-0.5 text-left hover:bg-white/5 cursor-pointer',
  itemOn: 'block w-full truncate rounded border border-amber-400/70 bg-amber-500/20 px-1 py-0.5 text-left cursor-pointer',
  num: 'w-16 rounded border border-white/15 bg-black/70 px-1.5 py-0.5 text-[11px] text-zinc-100',
  text: 'w-full rounded border border-white/15 bg-black/70 px-1.5 py-0.5 text-[11px] text-zinc-100',
  label: 'inline-flex items-center gap-1',
  dim: 'text-zinc-500',
  err: 'text-rose-300',
  badge:
    'rounded border border-emerald-400/60 bg-emerald-500/20 px-1.5 py-0.5 font-mono-tech text-[9px] font-semibold uppercase tracking-wider text-emerald-200',
});

export type SpectacleUi = typeof SPECTACLE_UI;
