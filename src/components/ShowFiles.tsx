import { Fragment, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { NativeStage, ShowMedia, ShowTimeline, TimelineEvent } from '../data/showFile';
import { timecode } from '../data/transportGlance';

export type FileAction =
  | 'show'
  | 'bundle'
  | 'rig'
  | 'dxf'
  | 'svg'
  | 'fieldsCsv'
  | 'glb'
  | 'csv'
  | 'inventoryCsv'
  | 'riggingPowerCsv'
  | 'patchSheetCsv'
  | 'instrumentScheduleCsv'
  | 'channelHookupCsv'
  | 'cueSheetCsv'
  | 'mvr';
export { timecode };

function describe(event: TimelineEvent, cueNames: Map<string, string>) {
  const parts: string[] = [];
  if (event.cueId) parts.push('Cue · ' + (cueNames.get(event.cueId) ?? event.cueId));
  if (event.music) parts.push(event.music.kind === 'none' ? 'Music off' : `Music · ${event.music.name} · ${event.music.playing ? 'play' : 'pause'}`);
  if (event.screen) parts.push(event.screen.kind === 'none' ? 'Main LED · no file' : `Main LED · ${event.screen.name} · ${event.screen.kind === 'image' ? 'image' : event.screen.playing ? 'play' : 'pause'}`);
  if (event.camera) parts.push('Camera · ' + event.camera.replaceAll('_', ' '));
  if (event.volume !== undefined) parts.push(`Volume · ${Math.round(event.volume * 100)}%`);
  if (event.bump) parts.push('Momentary FX · ' + (Object.entries(event.bump).filter(([, on]) => on).map(([k]) => k).join(', ') || 'release'));
  if (event.look) {
    if (event.look.blackout !== undefined) parts.push(event.look.blackout ? 'Blackout on' : 'Blackout off');
    const names = Object.keys(event.look).filter(k => k !== 'blackout').map(k => k.replace(/([A-Z])/g, ' $1').toLowerCase());
    if (names.length) parts.push('Desk · ' + names.join(', '));
  }
  return parts.join(' / ') || 'Clear cue selection';
}

function describeWallEvent(event: NativeStage['screenEvents'][number], wallNames: Map<string, string>) {
  const wall = wallNames.get(event.target) ?? event.target;
  if (event.kind === 'none') return `${wall} · clear`;
  const mode = event.kind === 'image' ? 'image' : event.playing ? 'play' : 'pause';
  const offset = event.kind === 'video' && event.offsetSeconds ? ` @${event.offsetSeconds}s` : '';
  return `${wall} · ${event.name} · ${mode}${offset}`;
}

export function DeskDialog({ title, onClose, className, children }: {title: string; onClose: () => void; className?: string; children: ReactNode}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog ref={dialog} className={className ? `desk-dialog ${className}` : 'desk-dialog'} aria-label={title} onCancel={e => { e.preventDefault(); onClose(); }}>
    <header><h2>{title}</h2><button aria-label={'Close ' + title} onClick={onClose}>Close</button></header>
    {children}
  </dialog>;
}

export type ShowExample = 'amber-walk-on' | 'split-rig' | 'steamboat-willie' | 'deep-house';

export function ShowFiles({ name, media, stage, timeline, missing, cueNames, lastMvrSummary, onViewMvrReport, onOpen, onOpenInViewer, onExample, onSave, onRelink, onError, onClose, rigExportIssue, localDesign, focusAction }: {
  name: string; media: ShowMedia; stage?: NativeStage; timeline?: ShowTimeline; missing: string[]; cueNames: Map<string, string>;
  lastMvrSummary?: { fileName: string; warnings: number; blocks: number };
  onViewMvrReport?: () => void;
  onOpen: (file: File) => Promise<void>; onOpenInViewer?: (file: File) => Promise<void>; onSave: (action: FileAction, filtered?: boolean) => Promise<void>;
  onExample: (name: ShowExample) => Promise<void>;
  onRelink: (files: File[]) => string; onError?: (message: string) => void; onClose: () => void;
  rigExportIssue?: string;
  focusAction?: 'open';
  localDesign?: {
    notice?: string; restore?: () => boolean; previous?: () => boolean; adopt?: () => void; retry?: () => void;
    recoveryDownload?: { name: string; download: () => void };
  };
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [filtered, setFiltered] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const picker = useRef<HTMLInputElement>(null);
  const openBtnRef = useRef<HTMLButtonElement>(null);
  const viewerPicker = useRef<HTMLInputElement>(null);
  const relink = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (focusAction === 'open') openBtnRef.current?.focus();
  }, [focusAction]);
  const job = async (fn: () => Promise<void>) => {
    setBusy(true); setNote('');
    try { await fn(); } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not complete the file operation.';
      if (mounted.current) setNote(msg);
      else onError?.(msg);
    }
    finally { if (mounted.current) setBusy(false); }
  };
  const wallNames = new Map((stage?.walls ?? []).map(w => [w.id, w.label || w.id]));
  const actions: Array<{ atMs: number; text: string }> = [
    ...(timeline?.events ?? []).map(e => ({ atMs: e.atMs, text: describe(e, cueNames) })),
    ...(stage?.screenEvents ?? []).map(e => ({ atMs: e.atMs, text: describeWallEvent(e, wallNames) })),
  ].sort((a, b) => a.atMs - b.atMs);
  const takeDuration = Math.max(timeline?.durationMs ?? 0, stage?.screenEvents.at(-1)?.atMs ?? 0);
  return <DeskDialog title="Show files" onClose={onClose}>
    <p className="file-show-name">{name}</p>
    <div className="file-actions">
      <button ref={openBtnRef} disabled={busy} onClick={() => picker.current?.click()}>Open show or rig…</button>
      {onOpenInViewer && <button disabled={busy} onClick={() => viewerPicker.current?.click()}>Open in viewer…</button>}
      <button disabled={busy} onClick={() => void job(() => onSave('show'))}>Save show JSON</button>
      <button disabled={busy} onClick={() => void job(() => onSave('bundle'))}>Save show bundle</button>
      <input type="file" hidden ref={picker} accept=".json,.zip,.mvr,application/json,application/zip" aria-label="Open show file"
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void job(async () => { await onOpen(f); onClose(); }); }}/>
      {onOpenInViewer && <input type="file" hidden ref={viewerPicker} accept=".json,.zip,application/json,application/zip" aria-label="Open show in viewer"
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void job(async () => { await onOpenInViewer(f); onClose(); }); }}/>}
    </div>
    <p>The show bundle includes the rig, cues and linked media for offline playback.</p>
    {localDesign && <>
      <h3>Local design</h3>
      {localDesign.notice && <p role="status">{localDesign.notice}</p>}
      <div className="file-actions">
        {localDesign.restore && <button disabled={busy} onClick={() => void job(async () => { if (localDesign.restore?.()) onClose(); })}>Restore saved design</button>}
        {localDesign.previous && <button disabled={busy} onClick={() => void job(async () => { if (localDesign.previous?.()) onClose(); })}>Restore previous design</button>}
        {localDesign.adopt && <button disabled={busy} onClick={localDesign.adopt}>Save as local design</button>}
        {localDesign.retry && <button disabled={busy} onClick={localDesign.retry}>Retry local design save</button>}
        {localDesign.recoveryDownload && <button disabled={busy} onClick={() => void job(async () => localDesign.recoveryDownload?.download())}>
          Download unsaved design JSON · {localDesign.recoveryDownload.name}
        </button>}
      </div>
    </>}
    <div className="file-actions">
      <button disabled={busy} onClick={() => void job(async () => { await onExample('amber-walk-on'); onClose(); })}>Open Amber Walk-on example</button>
      <button disabled={busy} onClick={() => void job(async () => { await onExample('split-rig'); onClose(); })}>Open Split Rig rehearsal</button>
      <button disabled={busy} onClick={() => void job(async () => { await onExample('steamboat-willie'); onClose(); })}>Open Steamboat Willie example</button>
      <button disabled={busy} onClick={() => void job(async () => { await onExample('deep-house'); onClose(); })}>Open Deep House rehearsal</button>
      <a href="https://github.com/jbrick2070/stageforge/blob/main/docs/show-format.md" target="_blank" rel="noreferrer">Format &amp; source</a>
    </div>
    <h3>Media</h3>
    <dl><dt>Music</dt><dd>{media.music.kind === 'none' ? 'None' : media.music.name}</dd>
      <dt>Main LED wall</dt><dd>{media.screen.kind === 'none' ? 'No file assigned' : media.screen.name + (media.screen.kind === 'video' ? (media.screen.playing ? ' · playing' : ' · paused') : ' · image')}</dd>
      {(stage?.walls ?? []).filter(w => w.id !== 'main-led').map(wall => {
        const names = [...new Set((stage?.screenEvents ?? []).filter(e => e.target === wall.id && e.kind !== 'none').map(e => e.name))];
        return <Fragment key={wall.id}><dt>{wall.label || wall.id}</dt><dd>{names.length ? names.join(', ') : 'No file assigned'}</dd></Fragment>;
      })}</dl>
    {missing.length > 0 && <p>Files to relink: {missing.join(', ')}</p>}
    <button disabled={!missing.length} onClick={() => relink.current?.click()}>Relink media files…</button>
    <input type="file" hidden multiple ref={relink} aria-label="Relink media files" accept="audio/*,video/*,image/*"
      onChange={e => {
        try { setNote(onRelink(Array.from(e.target.files ?? []))); }
        catch (err) { setNote(err instanceof Error ? err.message : 'Could not relink media files.'); }
        e.target.value = '';
      }}/>
    {(timeline || actions.length > 0) && <details className="take-list"><summary>Recorded actions · {timecode(takeDuration)} · {actions.length} events</summary>
      <ol>{actions.slice(page * 30, (page + 1) * 30).map((e, i) =>
        <li key={i}><time>{timecode(e.atMs)}</time><span>{e.text}</span></li>)}</ol>
      {actions.length > 30 && <div className="file-actions"><button disabled={!page} onClick={() => setPage(page - 1)}>Previous actions</button>
        <button disabled={(page + 1) * 30 >= actions.length} onClick={() => setPage(page + 1)}>Next actions</button></div>}
    </details>}
    <h3>Exchange formats</h3>
    <label>Drawing and exchange scope <select aria-label="Drawing and exchange scope" value={filtered ? 'visible' : 'full'} onChange={event => setFiltered(event.target.value === 'visible')}>
      <option value="full">Full show</option>
      <option value="visible">Visible objects only</option>
    </select></label>
    {filtered && <p>DXF, SVG, custom fields CSV and MVR use local visibility. Filtered MVR contains the visible scene and its exchange resources.</p>}
    <div className="file-formats">{([['mvr','Rig for consoles and visualizers','MVR'],['dxf','CAD plan','DXF'],['svg','Stage drawing','SVG'],['fieldsCsv','Custom fields','CSV'],['glb','3D scene','GLB'],['csv','DMX channel patch','CSV'],['patchSheetCsv','Patch sheet (per unit)','CSV'],['instrumentScheduleCsv','Instrument schedule','CSV'],['channelHookupCsv','Channel hookup','CSV'],['cueSheetCsv','Cue sheet','CSV'],['inventoryCsv','Equipment list','CSV'],['riggingPowerCsv','Rigging & power report','CSV'],['rig','Rig only','JSON']] as const).map(([kind, label, extension]) =>
      <button key={kind} disabled={busy || (kind === 'rig' && Boolean(rigExportIssue))} onClick={() => void job(() => onSave(kind, filtered))}>{label} <small>{extension}</small></button>)}</div>
    <p>The GLB stage model contains the venue, rig, set and screens. Audience and lighting preview are excluded.</p>
    {rigExportIssue && <p>{rigExportIssue}</p>}
    {lastMvrSummary && onViewMvrReport && (
      <div className="file-actions mvr-last-report-row">
        <button type="button" onClick={() => { onClose(); onViewMvrReport(); }}>
          Last MVR import report · {lastMvrSummary.fileName}
          {lastMvrSummary.blocks > 0
            ? ` (${lastMvrSummary.blocks} ${lastMvrSummary.blocks === 1 ? 'block' : 'blocks'})`
            : lastMvrSummary.warnings > 0
              ? ` (${lastMvrSummary.warnings} ${lastMvrSummary.warnings === 1 ? 'warning' : 'warnings'})`
              : ' (clean)'}
        </button>
      </div>
    )}
    <p role="status">{busy ? 'Preparing file…' : note}</p>
  </DeskDialog>;
}
