import { useCallback, useEffect, useRef, useState, type PointerEvent, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { StageEngine } from '../engine/StageEngine';
import type { RigConfig } from '../types/show';

const DEGREES = 180 / Math.PI;
type Interaction = 'pick' | 'aim' | null;
type SpotlightState = ReturnType<StageEngine['previewSpotlightState']>;

export function PreviewSpotlight({ engineRef, stageRef, revokeRef, rig, allowed, current }: {
  engineRef: RefObject<StageEngine | null>;
  stageRef: RefObject<HTMLDivElement | null>;
  revokeRef: RefObject<() => void>;
  rig: RigConfig;
  allowed: boolean;
  current: () => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [interaction, setInteraction] = useState<Interaction>(null);
  const [state, setState] = useState<SpotlightState>(null);
  const [fixtures, setFixtures] = useState<ReturnType<StageEngine['previewSpotlightFixtures']>>([]);
  const captured = useRef<{ element: HTMLDivElement; pointer: number } | null>(null);

  const releasePointer = useCallback(() => {
    const owned = captured.current;
    captured.current = null;
    if (owned?.element.hasPointerCapture(owned.pointer)) owned.element.releasePointerCapture(owned.pointer);
  }, []);

  const finishInteraction = useCallback(() => {
    releasePointer();
    setInteraction(null);
  }, [releasePointer]);

  const revoke = useCallback(() => {
    engineRef.current?.clearPreviewSpotlight(false);
    finishInteraction();
    setState(null);
  }, [engineRef, finishInteraction]);

  const refresh = useCallback(() => {
    const currentState = engineRef.current?.previewSpotlightState();
    if (currentState) setState(currentState);
  }, [engineRef]);

  useEffect(() => {
    revokeRef.current = revoke;
    const engine = engineRef.current;
    window.addEventListener('pagehide', revoke);
    return () => {
      window.removeEventListener('pagehide', revoke);
      if (revokeRef.current === revoke) revokeRef.current = () => {};
      engine?.clearPreviewSpotlight(false);
      releasePointer();
    };
  }, [engineRef, releasePointer, revoke, revokeRef]);

  useEffect(() => {
    if (!allowed || !open) return;
    const task = requestAnimationFrame(() => setFixtures(engineRef.current?.previewSpotlightFixtures() ?? []));
    return () => cancelAnimationFrame(task);
  }, [allowed, engineRef, open, rig]);

  useEffect(() => {
    if (!allowed) revoke();
  }, [allowed, revoke]);

  useEffect(() => {
    if (!interaction) return;
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') finishInteraction();
    };
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', finishInteraction);
    return () => {
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', finishInteraction);
    };
  }, [finishInteraction, interaction]);

  const select = (unitId: string) => {
    if (!current()) return revoke();
    const selection = engineRef.current?.selectPreviewSpotlight(unitId, current, revoke, refresh);
    if (selection) setState(selection);
    else revoke();
  };

  const aim = (event: PointerEvent<HTMLDivElement>) => {
    if (!current()) return revoke();
    const next = engineRef.current?.aimPreviewSpotlightAt(event.clientX, event.clientY);
    if (next) setState(next);
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!current()) return revoke();
    if (!event.isPrimary || event.button !== 0 || captured.current) return;
    event.preventDefault();
    if (interaction === 'pick') {
      const unitId = engineRef.current?.pickPreviewSpotlight(event.clientX, event.clientY);
      if (unitId) {
        select(unitId);
        finishInteraction();
      }
    } else if (interaction === 'aim' && state) {
      event.currentTarget.setPointerCapture(event.pointerId);
      captured.current = { element: event.currentTarget, pointer: event.pointerId };
      aim(event);
    }
  };
  const onPointerEnd = (event: PointerEvent<HTMLDivElement>) => {
    if (captured.current?.pointer === event.pointerId) finishInteraction();
  };

  const adjust = (action: Parameters<StageEngine['adjustPreviewSpotlight']>[0]) => {
    if (!current()) return revoke();
    const next = engineRef.current?.adjustPreviewSpotlight(action);
    if (next) setState(next);
  };

  return (
    <details className="spotlight-panel" onToggle={event => {
      const expanded = event.currentTarget.open;
      setOpen(expanded);
      if (!expanded) revoke();
      else if (allowed && current()) engineRef.current?.previewRig();
    }}>
      <summary>Spotlight</summary>
      {open && <div role="group" aria-label="Spotlight controls">
        <p>Preview only. The current cue keeps running.</p>
        <label className="spotlight-fixture">
          <span>Moving spotlight</span>
          <select aria-label="Moving spotlight" disabled={!allowed || !fixtures.length} value={state?.unitId ?? ''}
            onChange={event => event.target.value ? select(event.target.value) : revoke()}>
            <option value="">Select a moving spotlight</option>
            {fixtures.map(fixture => <option key={fixture.unitId} value={fixture.unitId}>{fixture.label}</option>)}
          </select>
        </label>
        {allowed && !fixtures.length && <p>This stage has no eligible moving spotlights.</p>}
        <div className="spotlight-actions">
          <button type="button" className="transport-btn" disabled={!allowed || !fixtures.length} aria-pressed={interaction === 'pick'}
            onClick={() => interaction === 'pick' ? finishInteraction() : setInteraction('pick')}>Pick in preview</button>
          <button type="button" className="transport-btn" disabled={!allowed || !state} aria-pressed={interaction === 'aim'}
            onClick={() => interaction === 'aim' ? finishInteraction() : setInteraction('aim')}>Aim in preview</button>
          <button type="button" className="transport-btn" disabled={!allowed || !state} aria-pressed={state?.sweeping ?? false}
            onClick={() => adjust({ sweeping: !state?.sweeping })}>Sweep</button>
          <button type="button" className="transport-btn" disabled={!allowed || state?.mode !== 'aim'}
            onClick={() => { finishInteraction(); adjust('cue'); }}>Return to cue</button>
        </div>
        {interaction && <p role="status">{interaction === 'pick' ? 'Choose a moving head in the preview.' : 'Drag across the stage to aim.'} Escape cancels.</p>}
        <div className="spotlight-ranges">
          {(['pan', 'tilt'] as const).map(axis => {
            const name = axis === 'pan' ? 'Pan' : 'Tilt';
            const limit = axis === 'pan' ? 270 : 135;
            const value = Math.round((state?.[axis] ?? 0) * DEGREES);
            return <label key={axis}>
              <span>{name}</span><span>{value}°</span>
              <input type="range" aria-label={name} aria-valuetext={value + ' degrees'} min={-limit} max={limit}
                value={value} disabled={!allowed || !state} onFocus={refresh}
                onKeyDown={event => {
                  if (!current() || !['Home', 'End', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return;
                  const live = engineRef.current?.previewSpotlightState();
                  if (live && live.mode !== 'aim') event.currentTarget.value = String(Math.round(live[axis] * DEGREES));
                }}
                onChange={event => adjust({ axis, radians: Number(event.target.value) / DEGREES })}/>
            </label>;
          })}
          <label>
            <span>Sweep speed</span><span>{Math.round((state?.speed ?? 0.45) * 100)}%</span>
            <input type="range" aria-label="Sweep speed" min={0} max={100} value={Math.round((state?.speed ?? 0.45) * 100)}
              disabled={!allowed || !state} onChange={event => adjust({ speed: Number(event.target.value) / 100 })}/>
          </label>
        </div>
      </div>}
      {allowed && interaction && stageRef.current && createPortal(
        <div className="spotlight-input-layer" data-testid="spotlight-input-layer" aria-hidden="true"
          onPointerDown={onPointerDown}
          onPointerMove={event => { if (captured.current?.pointer === event.pointerId) aim(event); }}
          onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd} onLostPointerCapture={onPointerEnd} />,
        stageRef.current,
      )}
    </details>
  );
}
