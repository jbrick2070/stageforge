import { useCallback, useEffect, useRef, useState } from 'react';
import { createLiveStore } from '../../state/liveTelemetry';

export interface MvrXchangeOffer {
  peerSessionId: string;
  stationName: string;
  commitUuid: string;
  fileName: string;
  comment: string;
  fileSize: number;
}

type Commit = Pick<MvrXchangeOffer, 'peerSessionId' | 'commitUuid'>;
type Transfer = Commit & { transferId: string };
export type MvrXchangeInterface = { name: string; address: string };
export type MvrXchangeConfig = { address: string; port: number };
type Status = { phase: 'starting' | 'listening' | 'stopping' | 'off'; port: number | null; error: string | null };
export type MvrXchangeStatus = Status & { type: 'status'; authority: DmxAuthorityBridge };
export type MvrXchangeEvent = MvrXchangeStatus | ({ authority: DmxAuthorityBridge } & (
  | ({ type: 'offer' } & MvrXchangeOffer)
  | { type: 'peer'; peerSessionId: string; stationName: string; connected: boolean }
  | ({ type: 'transfer'; phase: 'receiving' | 'cancelled' | 'failed'; error: string | null } & Transfer)
  | ({ type: 'transfer'; phase: 'received'; error: null; bytes: Uint8Array; digestSha256: string } & Transfer)
));
type SessionCommand =
  | { type: 'connect'; host: string; port: number }
  | { type: 'offer'; fileName: string; comment: string; bytes: Uint8Array }
  | ({ type: 'request' | 'cancel' | 'ack' } & Transfer);
export type MvrXchangeCommand = { authority: DmxAuthorityBridge } & (SessionCommand | { type: 'stop' | 'document' });

type OfferState = MvrXchangeOffer & {
  phase: 'offered' | 'receiving' | 'reviewing' | 'received' | 'cancelled' | 'failed';
  error?: string;
};
type Snapshot = Status & { offers: OfferState[]; peers: { peerSessionId: string; stationName: string }[] };
type Delivery = (offer: MvrXchangeOffer, bytes: Uint8Array, digest: string, isCurrent: () => boolean) => Promise<void>;
const EMPTY: Snapshot = { phase: 'off', port: null, error: null, offers: [], peers: [] };
const sameCommit = (first: Commit, second: Commit) => first.peerSessionId === second.peerSessionId && first.commitUuid === second.commitUuid;
const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
let generation = 0;

export function useMvrXchange(enabled: boolean, canStart: () => boolean, deliver: Delivery, clearReview: () => void) {
  const bridge = window.stageforgeDesktop;
  const available = enabled && window.top === window.self && typeof bridge?.mvrXchange === 'function' &&
    typeof bridge.onMvrXchangeEvent === 'function';
  const [store] = useState(() => createLiveStore<Snapshot>(EMPTY));
  const owner = useRef<{ authority: DmxAuthorityBridge; sent: boolean } | null>(null);
  const transfer = useRef<Transfer | null>(null);
  const drain = useRef<Promise<unknown>>(Promise.resolve());
  const update = useCallback((patch: Partial<Snapshot>) => store.set({ ...store.get(), ...patch }), [store]);
  const updateOffer = useCallback((id: Commit, phase: OfferState['phase'], error?: string) => {
    update({ offers: store.get().offers.map(offer => sameCommit(offer, id) ? { ...offer, phase, error } : offer) });
  }, [store, update]);
  const clear = useCallback((error: string | null = null) => {
    owner.current = null;
    transfer.current = null;
    clearReview();
    store.set({ ...EMPTY, error });
  }, [clearReview, store]);

  const close = useCallback((type: 'stop' | 'document') => {
    const current = owner.current;
    clear();
    if (!bridge || !current?.sent) return;
    update({ phase: 'stopping' });
    const authority = type === 'document' ? { ...current.authority, generation: ++generation } : current.authority;
    const task = bridge.mvrXchange({ type, authority });
    drain.current = task.catch(() => {});
    void task.then(() => {
      if (!owner.current && store.get().phase === 'stopping') update({ phase: 'off' });
    }, error => {
      if (!owner.current && store.get().phase === 'stopping') update({ phase: 'off', error: errorText(error) });
    });
  }, [bridge, clear, store, update]);

  const receive = useCallback((event: MvrXchangeEvent) => {
    const current = owner.current;
    if (!bridge || !current || current.authority.revision !== event.authority.revision ||
        current.authority.generation !== event.authority.generation) return;
    if (event.type === 'status') {
      const { phase, port, error } = event;
      if (phase === 'off') clear(error);
      else if (phase === 'stopping') {
        transfer.current = null;
        clearReview();
        store.set({ ...EMPTY, phase, error });
      } else update({ phase, port, error });
      return;
    }
    if (!canStart() || store.get().phase !== 'listening') return;
    if (event.type === 'peer') {
      const { peerSessionId, stationName } = event;
      const peers = store.get().peers.filter(peer => peer.peerSessionId !== peerSessionId);
      update({ peers: event.connected ? [...peers, { peerSessionId, stationName }] : peers });
    } else if (event.type === 'offer') {
      const { peerSessionId, stationName, commitUuid, fileName, fileSize, comment } = event;
      const offers = store.get().offers;
      if (!offers.some(offer => sameCommit(offer, event))) {
        // The service also bounds each peer's offer list. Keep this view bounded across reconnects.
        const oldest = offers.length < 128 ? -1 : offers.findIndex(offer => !transfer.current || !sameCommit(offer, transfer.current));
        const retained = oldest === -1 ? offers : offers.filter((_, index) => index !== oldest);
        update({ offers: [...retained, { peerSessionId, stationName, commitUuid, fileName, fileSize, comment, phase: 'offered' }] });
      }
    } else {
      const pending = transfer.current;
      if (!pending || pending.transferId !== event.transferId || !sameCommit(pending, event)) return;
      if (event.phase === 'received') {
        const offer = store.get().offers.find(item => sameCommit(item, pending));
        const isCurrent = () => owner.current === current && transfer.current === pending && canStart();
        updateOffer(pending, 'reviewing');
        let failure: string | undefined;
        void Promise.resolve().then(async () => {
          if (!offer || !isCurrent()) return;
          await deliver(offer, event.bytes, event.digestSha256, isCurrent);
        }).catch(error => {
          failure = errorText(error);
        }).finally(async () => {
          try { await bridge.mvrXchange({ ...pending, type: 'ack', authority: current.authority }); }
          catch { /* A closed session has already released the transfer. */ }
          if (isCurrent()) {
            transfer.current = null;
            updateOffer(pending, failure === undefined ? 'received' : 'failed', failure);
          }
        });
      } else {
        updateOffer(pending, event.phase, event.error ?? undefined);
        if (event.phase !== 'receiving') transfer.current = null;
      }
    }
  }, [bridge, canStart, clear, clearReview, deliver, store, update, updateOffer]);

  useEffect(() => {
    if (!available || !bridge) return;
    const unsubscribe = bridge.onMvrXchangeEvent(receive);
    const onPageHide = () => close('stop');
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      unsubscribe();
      onPageHide();
    };
  }, [available, bridge, close, receive]);

  const start = async (config: MvrXchangeConfig, showId: string) => {
    if (!available || !bridge || !canStart() || owner.current) return;
    const current = { authority: { revision: showId, generation: ++generation }, sent: false };
    owner.current = current;
    update({ phase: 'starting', port: null, error: null });
    try {
      await drain.current;
      if (owner.current !== current || !canStart()) return;
      current.sent = true;
      receive(await bridge.mvrXchange({ type: 'start', authority: current.authority, config }));
    } catch (error) {
      if (owner.current === current) clear(errorText(error));
    }
  };
  const send = async (command: SessionCommand) => {
    const current = owner.current;
    if (!bridge || !current || !canStart() || store.get().phase !== 'listening') throw new Error('Start an MVR-xchange session first.');
    return bridge.mvrXchange({ ...command, authority: current.authority });
  };
  const request = async (offer: Commit) => {
    if (transfer.current) throw new Error('An MVR transfer is already in progress.');
    const { peerSessionId, commitUuid } = offer;
    const pending = { peerSessionId, commitUuid, transferId: crypto.randomUUID() };
    transfer.current = pending;
    updateOffer(pending, 'receiving');
    try { await send({ type: 'request', ...pending }); }
    catch (error) {
      if (transfer.current !== pending) return;
      transfer.current = null;
      updateOffer(pending, 'failed', errorText(error));
      throw error;
    }
  };

  return {
    available, store, start, request,
    stop: () => close('stop'),
    invalidateDocument: useCallback(() => close('document'), [close]),
    listInterfaces: useCallback(() => available && bridge ? bridge.mvrXchange({ type: 'listInterfaces' }) : Promise.resolve([]), [available, bridge]),
    connect: (host: string, port: number) => send({ type: 'connect', host, port }),
    offer: async (prepare: () => Promise<Omit<Extract<SessionCommand, { type: 'offer' }>, 'type'>>) => {
      const current = owner.current;
      if (!current || !canStart() || store.get().phase !== 'listening') throw new Error('Start an MVR-xchange session first.');
      const file = await prepare();
      if (owner.current !== current) throw new Error('The MVR-xchange session ended while preparing the offer.');
      return send({ type: 'offer', ...file });
    },
    cancel: async (offer: Commit) => {
      const pending = transfer.current;
      if (pending && sameCommit(pending, offer)) await send({ type: 'cancel', ...pending });
    },
  };
}

export type MvrXchangeApi = ReturnType<typeof useMvrXchange>;
