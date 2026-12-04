import { useCallback, useEffect, useRef, useState } from 'react';
import { createLiveStore, type LiveStore } from '../state/liveTelemetry';
import { decodePsnPacket } from './psnProtocol';
import { createPsnCalibration, PsnPreviewController, type PsnCalibration } from './psnPreview';

export interface PsnInputSnapshot {
  diagnostics: ReturnType<PsnPreviewController['diagnostics']>;
  calibration: PsnCalibration;
  config: PsnInputConfigBridge | null;
  phase: PsnInputStatusBridge['phase'];
  port: number | null;
  error: string | null;
  droppedInvalid: number;
  droppedCapacity: number;
}

export interface PsnInputApi {
  available: boolean;
  preview: PsnPreviewController;
  store: LiveStore<PsnInputSnapshot>;
  start(config: PsnInputConfigBridge): void;
  stop(): void;
  invalidateDocument(): void;
  selectProp(propId: string | null): void;
  selectTracker(trackerId: number | null): void;
  setCalibration(calibration: PsnCalibration): void;
  calibrateToStageMarker(marker: PsnCalibration['originOffsetM']): void;
}

interface Request {
  authority: DmxAuthorityBridge;
  requestedAt: number | null;
  anchorMs: number | null;
  lastBatch: number;
  lastSentAt: number;
  stopping: boolean;
}

let generation = 0;
let revision = 'psn-document-0';
const sameAuthority = (a: DmxAuthorityBridge, b: DmxAuthorityBridge) =>
  a.revision === b.revision && a.generation === b.generation;

export function usePsnInput(enabled: boolean, syncPreview: (preview: PsnPreviewController) => void,
  canStart: () => boolean): PsnInputApi {
  const bridge = window.stageforgeDesktop;
  const available = enabled && window.top === window.self && typeof bridge?.psnInput === 'function' &&
    typeof bridge.onPsnInputStatus === 'function' && typeof bridge.onPsnInputBatch === 'function' &&
    typeof bridge.ackPsnInput === 'function';
  const [preview] = useState(() => new PsnPreviewController());
  const [store] = useState(() => createLiveStore<PsnInputSnapshot>({
    diagnostics: preview.diagnostics(performance.now()), calibration: createPsnCalibration(),
    phase: 'off', port: null, error: null, config: null, droppedInvalid: 0, droppedCapacity: 0,
  }));
  const owner = useRef<Request | null>(null);
  const documentBarrier = useRef<Promise<unknown>>(Promise.resolve());

  const publish = useCallback((update?: Partial<PsnInputSnapshot>) => {
    store.set({ ...store.get(), ...update, diagnostics: preview.diagnostics(performance.now()) });
  }, [preview, store]);

  const clear = useCallback((error: string | null = null) => {
    owner.current = null;
    preview.stop();
    syncPreview(preview);
    publish({ phase: 'off', port: null, error });
  }, [preview, publish, syncPreview]);

  const receiveStatus = useCallback((status: PsnInputStatusBridge) => {
    const current = owner.current;
    if (!current || !sameAuthority(current.authority, status.authority)) return;
    if (status.phase === 'off') {
      clear(status.error);
    } else if (status.phase === 'stopping') {
      current.stopping = true;
      preview.stop();
      syncPreview(preview);
      publish({ phase: 'stopping', port: null, error: status.error });
    } else if (status.phase === 'listening' && !current.stopping && current.anchorMs === null &&
        Number.isFinite(status.anchorMs) && status.anchorMs >= 0) {
      current.anchorMs = status.anchorMs;
      publish({ phase: 'listening', port: status.port, error: status.error });
    }
  }, [clear, preview, publish, syncPreview]);

  useEffect(() => {
    if (!available || !bridge) return;
    const offStatus = bridge.onPsnInputStatus(receiveStatus);
    const offBatch = bridge.onPsnInputBatch(batch => {
      const current = owner.current;
      if (!current || current.stopping || !sameAuthority(current.authority, batch.authority) ||
          !Number.isSafeInteger(batch.batchId) || batch.batchId <= current.lastBatch) return;
      current.lastBatch = batch.batchId;
      bridge.ackPsnInput({ authority: batch.authority, batchId: batch.batchId });
      if (current.anchorMs === null || current.requestedAt === null || !Number.isFinite(batch.sentAtMs) ||
          batch.sentAtMs < current.anchorMs || batch.sentAtMs < current.lastSentAt || batch.packets.length > 64) return;
      current.lastSentAt = batch.sentAtMs;
      const now = performance.now();
      // The request preceded the main-process anchor. Use the earlier bound so IPC delay never refreshes a sample.
      const offset = Math.min(current.requestedAt - current.anchorMs, now - batch.sentAtMs);
      for (const { data, receivedAtMs } of batch.packets) {
        if (!Number.isFinite(receivedAtMs) || receivedAtMs > batch.sentAtMs) continue;
        const packet = decodePsnPacket(data);
        if (packet) preview.receive(packet, receivedAtMs + offset, now);
      }
      publish({ droppedInvalid: batch.droppedInvalid, droppedCapacity: batch.droppedCapacity });
    });
    const expiryPoll = window.setInterval(() => {
      if (store.get().phase === 'listening') publish();
    }, 100);
    const onPageHide = () => {
      const current = owner.current;
      if (current?.requestedAt != null) void bridge.psnInput({ type: 'stop', authority: current.authority }).catch(() => {});
      if (current) clear();
    };
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      window.clearInterval(expiryPoll);
      offStatus();
      offBatch();
      onPageHide();
    };
  }, [available, bridge, clear, preview, publish, receiveStatus, store]);

  const start = useCallback((config: PsnInputConfigBridge) => {
    if (!available || !bridge || owner.current || !canStart()) return;
    const authority = { revision, generation: ++generation };
    const attempt: Request = { authority, requestedAt: null, anchorMs: null,
      lastBatch: 0, lastSentAt: -Infinity, stopping: false };
    owner.current = attempt;
    publish({ phase: 'starting', port: null, error: null, config, droppedInvalid: 0, droppedCapacity: 0 });
    void documentBarrier.current.then(async () => {
      if (owner.current !== attempt || attempt.stopping) return;
      if (!canStart()) {
        clear();
        return;
      }
      const now = performance.now();
      attempt.requestedAt = now;
      preview.start(now);
      receiveStatus(await bridge.psnInput({ type: 'start', authority, config }));
    }).catch(error => {
      if (owner.current === attempt && !attempt.stopping) clear(String(error?.message ?? error));
    });
  }, [available, bridge, canStart, clear, preview, publish, receiveStatus]);

  const stop = useCallback(() => {
    const current = owner.current;
    if (!bridge || !current || current.stopping) return;
    if (current.requestedAt === null) {
      clear();
      return;
    }
    current.stopping = true;
    preview.stop();
    syncPreview(preview);
    publish({ phase: 'stopping', port: null });
    void bridge.psnInput({ type: 'stop', authority: current.authority }).then(
      () => { if (owner.current === current) clear(); },
      error => { if (owner.current === current) clear(String(error?.message ?? error)); },
    );
  }, [bridge, clear, preview, publish, syncPreview]);

  const invalidateDocument = useCallback(() => {
    if (!available || !bridge) return;
    revision = `psn-document-${++generation}`;
    const authority = { revision, generation };
    preview.reset();
    clear();
    publish({ calibration: createPsnCalibration(), droppedInvalid: 0, droppedCapacity: 0 });
    documentBarrier.current = bridge.psnInput({ type: 'document', authority }).catch(() => {});
  }, [available, bridge, clear, preview, publish]);

  const bind = (propId: string | null, trackerId: number | null) => {
    preview.bind(propId, trackerId, performance.now());
    syncPreview(preview);
    publish();
  };

  const setCalibration = (calibration: PsnCalibration) => {
    if (preview.setCalibration(calibration)) publish({ calibration });
  };

  return {
    available, preview, store, start, stop, invalidateDocument,
    selectProp: propId => bind(propId, store.get().diagnostics.trackerId),
    selectTracker: trackerId => bind(preview.propId, trackerId),
    setCalibration,
    calibrateToStageMarker(marker) {
      const calibration = preview.calibrateToStageMarker(marker, performance.now());
      if (calibration) publish({ calibration });
    },
  };
}
