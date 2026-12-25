import { useEffect } from 'react';
import './WatchView.css';

const IDLE_MS = 4000;
const WAKING_MS = 400;
const OPEN_OVERLAY_SELECTOR =
  '.cinema-tools [aria-expanded="true"], .concert-dock[data-open="true"], [role="dialog"], dialog[open], [aria-modal="true"]';
const HOVER_CONTROLS_SELECTOR =
  '.cinema-tools:hover, .cinema-build:hover, .concert-dock:hover, .demo-progress:hover';

export function WatchView({ playing }: { playing: boolean }) {
  useEffect(() => {
    const root = document.querySelector<HTMLElement>('.stage-workstation');
    if (!root) return;

    let idleTimer: number | null = null;
    let wakeTimer: number | null = null;
    let wakePointerId: number | null = null;

    const clearIdleTimer = () => {
      if (idleTimer !== null) {
        window.clearTimeout(idleTimer);
        idleTimer = null;
      }
    };

    const clearWakeTimer = () => {
      if (wakeTimer !== null) {
        window.clearTimeout(wakeTimer);
        wakeTimer = null;
      }
    };

    const setIdleState = (next: 'true' | 'waking' | null) => {
      if (next === null) {
        delete root.dataset.watchIdle;
      } else {
        root.dataset.watchIdle = next;
      }
    };

    const scheduleIdle = () => {
      clearIdleTimer();
      if (!playing) return;
      idleTimer = window.setTimeout(() => {
        idleTimer = null;
        if (!playing) return;
        if (
          document.querySelector(OPEN_OVERLAY_SELECTOR) ||
          (window.matchMedia?.('(hover: hover)').matches && document.querySelector(HOVER_CONTROLS_SELECTOR))
        ) {
          scheduleIdle();
          return;
        }
        setIdleState('true');
      }, IDLE_MS);
    };

    const wakeImmediately = () => {
      clearWakeTimer();
      wakePointerId = null;
      if (root.dataset.watchIdle !== undefined) {
        setIdleState(null);
      }
      scheduleIdle();
    };

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      // Blackout always works on the first tap — wake immediately without suppressing its click.
      if (target?.closest('.cinema-blackout')) {
        wakeImmediately();
        return;
      }
      if (e.pointerType === 'touch' && root.dataset.watchIdle === 'true') {
        clearIdleTimer();
        clearWakeTimer();
        wakePointerId = e.pointerId;
        setIdleState('waking');
        wakeTimer = window.setTimeout(() => {
          wakeTimer = null;
          wakePointerId = null;
          setIdleState(null);
          scheduleIdle();
        }, WAKING_MS);
        return;
      }
      if (root.dataset.watchIdle === 'waking') return;
      wakeImmediately();
    };

    const onPointerMove = (e: PointerEvent) => {
      if (root.dataset.watchIdle === 'waking') {
        if (wakePointerId === null || e.pointerId === wakePointerId) return;
      }
      wakeImmediately();
    };

    const onPointerEnd = (e: PointerEvent) => {
      if (wakePointerId !== null && e.pointerId === wakePointerId) {
        wakePointerId = null;
      }
    };

    const onActivity = () => {
      wakeImmediately();
    };

    if (!playing) {
      setIdleState(null);
      return;
    }

    scheduleIdle();
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('pointermove', onPointerMove, true);
    document.addEventListener('pointerup', onPointerEnd, true);
    document.addEventListener('pointercancel', onPointerEnd, true);
    document.addEventListener('keydown', onActivity, true);
    document.addEventListener('wheel', onActivity, { capture: true, passive: true });
    document.addEventListener('focusin', onActivity, true);

    return () => {
      clearIdleTimer();
      clearWakeTimer();
      setIdleState(null);
      document.removeEventListener('pointerdown', onPointerDown, true);
      document.removeEventListener('pointermove', onPointerMove, true);
      document.removeEventListener('pointerup', onPointerEnd, true);
      document.removeEventListener('pointercancel', onPointerEnd, true);
      document.removeEventListener('keydown', onActivity, true);
      document.removeEventListener('wheel', onActivity, true);
      document.removeEventListener('focusin', onActivity, true);
    };
  }, [playing]);

  return null;
}
