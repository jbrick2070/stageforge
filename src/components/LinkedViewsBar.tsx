import { useEffect, useId, useRef, useState } from 'react';
import { PanelsTopLeft } from 'lucide-react';
import type { LinkedViewMode, SectionClipState } from '../engine/linkedViewState';
import './LinkedViewsBar.css';

const MODES: readonly { id: LinkedViewMode; label: string }[] = [
  { id: 'perspective', label: '3D Persp' },
  { id: 'ortho-top', label: 'Top' },
  { id: 'ortho-front', label: 'Front' },
  { id: 'ortho-side', label: 'Side' },
];

interface LinkedViewsBarProps {
  mode: LinkedViewMode;
  section: SectionClipState;
  sectionRange: { min: number; max: number };
  linked: boolean;
  luxEnabled: boolean;
  onMode: (mode: LinkedViewMode) => void;
  onSection: (section: SectionClipState) => void;
  onToggleLinked: () => void;
  onToggleLux: () => void;
  onFrame: () => void;
}

export function LinkedViewsBar({
  mode, section, sectionRange, linked, luxEnabled, onMode, onSection, onToggleLinked, onToggleLux, onFrame,
}: LinkedViewsBarProps) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      setOpen(false);
      trigger.current?.focus();
    };
    window.addEventListener('pointerdown', closeOutside);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      window.removeEventListener('pointerdown', closeOutside);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  return (
    <div ref={root} className="linked-views-control">
      <button ref={trigger} type="button" className="transport-btn linked-views-trigger" aria-label="Views"
        aria-expanded={open} aria-controls={open ? id : undefined} title="Views" onClick={() => setOpen(value => !value)}>
        <PanelsTopLeft aria-hidden="true" /><span>Views</span>
      </button>
      {open && (
        <section className="linked-views-panel" id={id} aria-label="Viewport controls">
          <div className="linked-views-modes" role="group" aria-label="Camera projection">
            {MODES.map(({ id, label }) => (
              <button type="button" className="transport-btn" key={id} aria-pressed={mode === id} onClick={() => onMode(id)}>{label}</button>
            ))}
            <button type="button" className="transport-btn" onClick={onFrame}>Frame</button>
          </div>
          <div className="linked-views-modes" role="group" aria-label="Viewport overlays">
            <button type="button" className="transport-btn" aria-pressed={linked} onClick={onToggleLinked}>Linked 2D Plan</button>
            <button type="button" className="transport-btn lux-overlay-toggle" aria-pressed={luxEnabled} onClick={() => {
              onToggleLux();
              setOpen(false);
              trigger.current?.focus();
            }}>Lux</button>
          </div>
          <div className="linked-section">
            <label><input type="checkbox" checked={section.enabled} onChange={event => onSection({ ...section, enabled: event.target.checked })} /> Section clip</label>
            {section.enabled && (
              <>
                <div className="linked-section-tools">
                  <label>Axis <select aria-label="Section axis" value={section.axis} onChange={event => onSection({ ...section, axis: event.target.value as SectionClipState['axis'] })}>
                    <option value="x">X</option>
                    <option value="y">Y</option>
                    <option value="z">Z</option>
                  </select></label>
                  <button type="button" className="transport-btn" aria-pressed={section.invert} onClick={() => onSection({ ...section, invert: !section.invert })}>Flip</button>
                </div>
                <label className="linked-section-range">
                  <span>Position <output>{section.positionM.toFixed(2)} m</output></span>
                  <input type="range" aria-label="Section position" min={sectionRange.min} max={sectionRange.max} step={0.05}
                    value={section.positionM} onChange={event => onSection({ ...section, positionM: event.target.valueAsNumber })} />
                </label>
              </>
            )}
            <p>Clips this view only — exports &amp; print unchanged.</p>
          </div>
        </section>
      )}
    </div>
  );
}
