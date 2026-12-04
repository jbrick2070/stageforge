import { useEffect, useMemo, useState } from 'react';
import { useLive } from '../state/liveTelemetry';
import { mvrXchangeProposalBlock, type MvrXchangeProposal } from '../interchange/mvr/mvrXchangeReview';
import type { MvrXchangeApi, MvrXchangeInterface } from '../interchange/mvr/useMvrXchange';
import { MvrFindings } from './MvrImportReport';

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const fileSize = (bytes: number) => bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KiB`;

export function MvrXchangePanel({ exchange, showId, onOffer, onClose }: {
  exchange: MvrXchangeApi;
  showId: string;
  onOffer: (comment: string) => Promise<void>;
  onClose: () => void;
}) {
  const { phase, port, error: sessionError, peers, offers } = useLive(exchange.store);
  const [interfaces, setInterfaces] = useState<MvrXchangeInterface[]>([]);
  const [address, setAddress] = useState('');
  const [listenPort, setListenPort] = useState('0');
  const [endpoint, setEndpoint] = useState('');
  const [comment, setComment] = useState('');
  const [error, setError] = useState('');
  const [offering, setOffering] = useState(false);
  const { listInterfaces } = exchange;
  useEffect(() => {
    let active = true;
    void listInterfaces().then(items => {
      if (active) setInterfaces(items);
    }, failure => { if (active) setError(errorText(failure)); });
    return () => { active = false; };
  }, [listInterfaces]);
  const run = (action: () => Promise<unknown>) => {
    setError('');
    void action().catch(failure => setError(errorText(failure)));
  };
  const connected = phase === 'listening';
  const busy = offers.some(offer => offer.phase === 'receiving' || offer.phase === 'reviewing');
  const portNumber = /^\d{1,5}$/.test(listenPort) ? Number(listenPort) : -1;
  return <section className="desk-dialog mvr-xchange-panel" aria-label="MVR-xchange">
    <header><h2>MVR-xchange</h2><button onClick={onClose} aria-label="Close MVR-xchange">Close</button></header>
    <p>Two StageForge peers are verified over TCP loopback in CI. Named vendor interoperability claims are deferred pending a dated capture from a real peer. MVR-xchange has no wire authentication; any host able to reach the chosen interface and port can request offered commits.</p>
    <p role="status" data-testid="mvr-xchange-status">{{ off: 'Off', starting: 'Starting', listening: 'Listening', stopping: 'Stopping' }[phase]}</p>
    {port !== null && <p>Listening port <output data-testid="mvr-xchange-port">{port}</output></p>}
    <div className="mvr-xchange-fields">
      <label>Network interface<select value={address} disabled={phase !== 'off'} onChange={event => setAddress(event.target.value)}>
        <option value="">Select an interface</option>
        {interfaces.map(item => <option key={item.address} value={item.address}>{item.name} · {item.address}</option>)}
      </select></label>
      <label>TCP port<input inputMode="numeric" value={listenPort} disabled={phase !== 'off'} onChange={event => setListenPort(event.target.value)} /></label>
    </div>
    <div className="file-actions">
      <button disabled={phase !== 'off' || !address || portNumber < 0 || portNumber > 65535}
        onClick={() => run(() => exchange.start({ address, port: portNumber }, showId))}>Start session</button>
      <button disabled={phase === 'off' || phase === 'stopping'} onClick={exchange.stop}>Stop session</button>
    </div>
    <label>Peer host:port<input value={endpoint} placeholder="127.0.0.1:54321" disabled={!connected} onChange={event => setEndpoint(event.target.value)} /></label>
    <button disabled={!connected || !endpoint.trim()} onClick={() => run(async () => {
      const match = /^([^:\s]+):(\d{1,5})$/.exec(endpoint.trim());
      if (!match || Number(match[2]) < 1 || Number(match[2]) > 65535) throw new Error('Enter a peer host and TCP port.');
      await exchange.connect(match[1], Number(match[2]));
    })}>Connect to peer</button>
    {peers.length > 0 && <p>Connected · {peers.map(peer => peer.stationName).join(', ')}</p>}
    <label>Commit comment<input value={comment} maxLength={512} disabled={!connected} onChange={event => setComment(event.target.value)} /></label>
    <button disabled={!connected || offering} onClick={() => run(async () => {
      setOffering(true);
      try { await onOffer(comment); }
      finally { setOffering(false); }
    })}>Offer current rig commit</button>
    <h3>Offered revisions</h3>
    {!offers.length && <p>Waiting for revision announcements.</p>}
    <ul className="mvr-finding-list">
      {offers.map(offer => {
        const peerConnected = peers.some(peer => peer.peerSessionId === offer.peerSessionId);
        const retry = offer.phase === 'failed' || offer.phase === 'cancelled';
        return <li className="mvr-finding" key={`${offer.peerSessionId}/${offer.commitUuid}`}>
          <strong>{offer.stationName} · {offer.fileName}</strong>
          {offer.comment && <p>{offer.comment}</p>}
          <p>{fileSize(offer.fileSize)} · {{ offered: 'Available', receiving: 'Receiving', reviewing: 'Checking archive',
            received: 'Transferred', cancelled: 'Transfer cancelled', failed: 'Transfer failed' }[offer.phase]}</p>
          {offer.error && <p role="alert">{offer.error}</p>}
          {offer.phase === 'receiving' ? <button onClick={() => run(() => exchange.cancel(offer))}>Cancel transfer</button>
            : offer.phase !== 'reviewing' && <button disabled={!connected || !peerConnected || busy} onClick={() => run(() => exchange.request(offer))}>
              {retry ? 'Retry' : 'Request transfer'}
            </button>}
        </li>;
      })}
    </ul>
    {(error || sessionError) && <p role="alert">{error || sessionError}</p>}
  </section>;
}

interface MvrXchangeReviewProps {
  proposal: MvrXchangeProposal;
  stale: boolean;
  busy: boolean;
  canRefresh: boolean;
  onAccept: (remaps: Readonly<Record<string, string>>) => void;
  onRefresh: () => Promise<void>;
  onReject: () => void;
  onStop: () => void;
}

export function MvrXchangeReviewHost({ exchange, ...props }: Omit<MvrXchangeReviewProps, 'canRefresh'> & { exchange: MvrXchangeApi }) {
  const { phase, peers, offers } = useLive(exchange.store);
  const canRefresh = phase === 'listening' && peers.some(peer => peer.peerSessionId === props.proposal.peerSessionId) &&
    !offers.some(offer => offer.phase === 'receiving' || offer.phase === 'reviewing');
  return <MvrXchangeReview {...props} canRefresh={canRefresh} />;
}

function MvrXchangeReview({ proposal, stale, busy, canRefresh, onAccept, onRefresh, onReject, onStop }: MvrXchangeReviewProps) {
  const [remaps, setRemaps] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const block = useMemo(() => mvrXchangeProposalBlock(proposal, remaps), [proposal, remaps]);
  const { changes } = proposal;
  return <section className="desk-dialog mvr-xchange-panel mvr-report-dialog" role="dialog" aria-label="MVR-xchange Review">
    <header><h2>MVR-xchange Review</h2><button onClick={onStop}>Stop session</button></header>
    <p className="file-show-name">{proposal.fileName}</p>
    {proposal.comment && <p>{proposal.comment}</p>}
    <dl><dt>Peer session</dt><dd>{proposal.peerSessionId}</dd><dt>Commit UUID</dt><dd>{proposal.commitUuid}</dd><dt>File size</dt><dd>{fileSize(proposal.fileSize)}</dd></dl>
    {stale && <p role="alert"><strong>Stale proposal</strong> · The local show was edited. Re-request this revision to review it against the current show.</p>}
    <p>Identity-matched changes · {changes.matched} matched · {changes.updated} updated · {changes.added} added · {changes.removed} removed</p>
    <p>Local cues, takes, and media preserved.</p>
    <MvrFindings report={proposal.report} />
    {proposal.conflicts.length > 0 && <>
      <h3>Referenced targets</h3>
      {proposal.conflicts.map(conflict => <div key={conflict.id}>
        <label>Remap target · {conflict.label}
          <select value={remaps[conflict.id] ?? ''} disabled={stale || !conflict.options.length} onChange={event => {
            setError('');
            setRemaps({ ...remaps, [conflict.id]: event.target.value });
          }}>
            <option value="">{conflict.options.length ? 'Choose a compatible target' : 'No compatible target available'}</option>
            {conflict.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
          </select>
        </label>
        <p>{conflict.references.join(' · ')}</p>
      </div>)}
    </>}
    <div className="mvr-report-footer">
      {block && <p role="status">{block}</p>}
      {busy && <p role="status">Stop take recording or playback to accept this revision.</p>}
      {error && <p role="alert">{error}</p>}
      <div className="mvr-report-actions">
        {stale && <button disabled={!canRefresh} onClick={() => void onRefresh().catch(failure => setError(errorText(failure)))}>Re-request revision</button>}
        <button onClick={onReject}>Reject</button>
        <button className="mvr-import-confirm" disabled={stale || busy || Boolean(block)} onClick={() => {
          try { onAccept(remaps); } catch (failure) { setError(errorText(failure)); }
        }}>Accept</button>
      </div>
    </div>
  </section>;
}
