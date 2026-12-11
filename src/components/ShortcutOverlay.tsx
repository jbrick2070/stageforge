import { useEffect, useRef } from 'react';
import { Keyboard, X } from 'lucide-react';
import { SHORTCUT_SECTIONS } from '../input/hotkeyPolicy';

export function ShortcutOverlay({
  viewerMode,
  onClose,
}: {
  viewerMode: boolean;
  onClose: () => void;
}) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key === 'Tab') {
        const root = dialogRef.current;
        if (!root) return;
        const focusables = Array.from(
          root.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'),
        );
        if (!focusables.length) {
          e.preventDefault();
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;
        if (e.shiftKey) {
          if (active === first || !root.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !root.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => {
      window.removeEventListener('keydown', onKey, true);
      if (previouslyFocused && previouslyFocused.isConnected) {
        previouslyFocused.focus();
      }
    };
  }, [onClose]);

  return (
    <div
      ref={dialogRef}
      className="fixed inset-0 z-[75] flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="shortcut-overlay-title"
      data-testid="shortcut-overlay"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="glass-panel w-full max-w-3xl max-h-[85vh] overflow-y-auto rounded-xl border border-cyan-400/35 bg-[#0b101a]/95 p-5 shadow-2xl text-zinc-100">
        <div className="flex items-center justify-between gap-3 pb-3 mb-4 border-b border-white/10">
          <div className="flex items-center gap-2">
            <Keyboard className="w-5 h-5 text-cyan-300" aria-hidden="true" />
            <h2 id="shortcut-overlay-title" className="text-base font-semibold tracking-tight text-white">
              Keyboard &amp; 3D Navigation Shortcuts
            </h2>
          </div>
          <button
            ref={closeRef}
            type="button"
            onClick={onClose}
            aria-label="Close shortcuts"
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-white/5 hover:bg-white/15 border border-white/15 text-xs font-mono-tech text-zinc-200 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            Close
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {SHORTCUT_SECTIONS.map((section) => {
            const entries = section.entries.filter(
              (entry) => !viewerMode || entry.mode !== 'editor',
            );
            if (!entries.length) return null;
            return (
              <section
                key={section.id}
                className="rounded-lg border border-white/10 bg-white/[0.03] p-3.5"
                aria-label={section.title}
              >
                <h3 className="text-xs font-semibold uppercase tracking-wider text-cyan-300 mb-2.5">
                  {section.title}
                </h3>
                <dl className="space-y-2 text-xs">
                  {entries.map((entry) => (
                    <div key={entry.keys} className="flex items-start justify-between gap-3">
                      <dt className="shrink-0">
                        <kbd className="inline-block px-1.5 py-0.5 rounded bg-black/60 border border-white/20 font-mono-tech text-[11px] text-cyan-100">
                          {entry.keys}
                        </kbd>
                      </dt>
                      <dd className="text-right text-zinc-300 leading-snug">{entry.label}</dd>
                    </div>
                  ))}
                </dl>
              </section>
            );
          })}
        </div>
        <p className="mt-4 pt-3 border-t border-white/10 text-[11px] text-zinc-400">
          Focused buttons, sliders, menus, and text fields always keep their own keys. Strobe (Shift+S) and Motor Drop (Shift+D) require Shift in Editor mode to prevent stray keypresses.
        </p>
      </div>
    </div>
  );
}
