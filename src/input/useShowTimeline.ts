import { useEffect, useRef, useState } from 'react';
import type { ShowState } from '../types/show';
import type { ShowTimeline, SmpteFrameRate, TimelineEvent } from '../data/showFile';
import type { ResolvedTakeFrame, TransportFrame } from '../data/showClock';
import type { CueFadeDescriptor } from '../data/cueFade';
import {
  ShowTransport,
  frameDelta,
  type DeskFrame,
  type ShowTransportSnapshot,
  type TakeSnapshot,
  type TransportMode,
} from './showTransport';

export { frameDelta };
export type { DeskFrame, TakeSnapshot, TransportMode };

const FALLBACK_TICK_MS = 100;

/**
 * React adapter over DOM-free `ShowTransport`.
 * Drives `tick()` from rAF, a 100 ms interval fallback, `visibilitychange`,
 * and external engine frame ticks (covering Editor-VR `setAnimationLoop`).
 */
export function useShowTimeline(
  sample: () => DeskFrame,
  apply: (event: TimelineEvent | ResolvedTakeFrame, lateMs: number) => void,
  endReplay: (preserveLiveBumps: boolean) => void,
  minDurationMs: () => number = () => 0,
  onSyncAudioFile?: (expectedOffsetSeconds: number, trackName: string) => void,
) {
  const [snap, setSnap] = useState<ShowTransportSnapshot>({
    timeline: undefined,
    mode: 'idle',
    timeMs: 0,
    canResume: false,
  });

  const rafRef = useRef(0);
  const intervalRef = useRef(0);
  const transportRef = useRef<ShowTransport | null>(null);

  const stopDrivers = () => {
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (intervalRef.current) {
      window.clearInterval(intervalRef.current);
      intervalRef.current = 0;
    }
  };

  const ensureDrivers = () => {
    const transport = transportRef.current;
    if (!transport || transport.getMode() === 'idle') {
      stopDrivers();
      return;
    }
    if (!rafRef.current) {
      const step = () => {
        rafRef.current = 0;
        const t = transportRef.current;
        if (!t || !t.tick()) {
          stopDrivers();
          return;
        }
        rafRef.current = requestAnimationFrame(step);
      };
      rafRef.current = requestAnimationFrame(step);
    }
    if (!intervalRef.current) {
      intervalRef.current = window.setInterval(() => {
        const t = transportRef.current;
        if (!t || !t.tick()) {
          stopDrivers();
        }
      }, FALLBACK_TICK_MS);
    }
  };

  const onStateChange = (next: ShowTransportSnapshot) => {
    setSnap(next);
    if (next.mode === 'idle') stopDrivers();
    else ensureDrivers();
  };

  if (!transportRef.current) {
    transportRef.current = new ShowTransport({
      sample,
      apply,
      endReplay,
      minDurationMs,
      onStateChange,
      onSyncAudioFile,
    });
  } else {
    transportRef.current.setCallbacks({
      sample,
      apply,
      endReplay,
      minDurationMs,
      onStateChange,
      onSyncAudioFile,
    });
  }

  const transport = transportRef.current;

  // React commits can occur between animation frames, including short button holds.
  useEffect(() => {
    transport.sampleChange();
  });

  useEffect(() => {
    const onVisibilityChange = () => {
      if (transportRef.current && transportRef.current.getMode() !== 'idle') {
        transportRef.current.tick();
        if (transportRef.current.getMode() !== 'idle') ensureDrivers();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      stopDrivers();
    };
  }, []);

  const tick = () => {
    if (!transport.tick()) stopDrivers();
  };

  return {
    timeline: snap.timeline,
    mode: snap.mode,
    timeMs: snap.timeMs,
    canResume: snap.canResume,
    record: (meta?: { frameRate?: SmpteFrameRate; timecodeOffsetMs?: number }) => {
      transport.record(meta);
      ensureDrivers();
    },
    cancelRecording: () => {
      const ok = transport.cancelRecording();
      if (ok) stopDrivers();
      return ok;
    },
    play: (resume = false) => {
      transport.play(resume);
      ensureDrivers();
    },
    pause: () => {
      transport.pause();
      stopDrivers();
    },
    clearResume: () => {
      transport.clearResume();
    },
    seek: (requestedMs: number, hold = false) => {
      transport.seek(requestedMs, hold);
      if (transport.getMode() === 'idle') stopDrivers();
      else ensureDrivers();
    },
    playhead: () => transport.playhead(),
    stop: (opts?: { preserveLiveBumps?: boolean }) => {
      transport.stop(opts);
      stopDrivers();
    },
    replace: (next?: ShowTimeline, base?: TransportFrame | 'keep') => {
      transport.replace(next, base);
      stopDrivers();
    },
    readTakeSnapshot: (): TakeSnapshot => transport.readTakeSnapshot(),
    /** Current desk frame (the record sampler); seeds Event 0 when binding on a blank take. */
    sample,
    replaceTakeSnapshot: (next: TakeSnapshot) => {
      transport.replaceTakeSnapshot(next);
      stopDrivers();
    },
    syncWallDuration: (ms: number, hasWallEvents: boolean, allowShrink = false) =>
      transport.syncWallDuration(ms, hasWallEvents, allowShrink),
    snapshot: () => transport.snapshot(),
    remapLooks: (remap: <T extends Partial<ShowState>>(look: T) => T) => transport.remapLooks(remap),
    chaseSeek: (requestedMs: number, running: boolean) => transport.chaseSeek(requestedMs, running),
    chaseAdvance: (requestedMs: number) => transport.chaseAdvance(requestedMs),
    resolveFrameAt: (requestedMs: number, running: boolean) => transport.resolveFrameAt(requestedMs, running),
    resetChase: () => transport.resetChase(),
    setMetadata: (meta: { frameRate?: SmpteFrameRate; timecodeOffsetMs?: number }) => transport.setMetadata(meta),
    publishCueTransition: (
      next: { look: ShowState; cueId: string; screen?: DeskFrame['screen'] },
      cueFade?: CueFadeDescriptor,
    ) => transport.publishCueTransition(next, cueFade),
    publishCueFadeInterruption: (cueFade: CueFadeDescriptor) => transport.publishCueFadeInterruption(cueFade),
    sampleNow: () => transport.sampleChange(),
    tick,
    read: () => transport.read(),
    isPlaying: () => transport.isPlaying(),
    isRecording: () => transport.isRecording(),
  };
}
