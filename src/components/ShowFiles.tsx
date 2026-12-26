import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { NativeStage, ShowMedia, ShowTimeline, TimelineEvent } from '../data/showFile';
import { bundleAssetKey, gdtfSpecKey, isGdtfBundleAsset, type BundleAssetManifestEntry } from '../data/bundleAssets';
import { trajectoryAttachment } from '../data/showBundle';
import { buildDmxPatch, fixtureInterchangeKey, formatDmxLabel } from '../data/dmxPatch';
import { BUNDLED_GDTF_PROFILES } from '../dmx/gdtfPersonality';
import type { GdtfAttachment, GdtfPersonalityBinding } from '../dmx/gdtfPlayback';
import type { RigConfig } from '../types/show';
import type { SpectacleTrajectoryAsset } from '../types/spectacleTypes';
import { timecode } from '../data/transportGlance';

export type FileAction =
  | 'sfshow'
  | 'show'
  | 'loose-show'
  | 'bundle'
  | 'template'
  | 'rig'
  | 'dxf'
  | 'svg'
  | 'fieldsCsv'
  | 'glb'
  | 'glbStage'
  | 'csv'
  | 'inventoryCsv'
  | 'riggingPowerCsv'
  | 'patchSheetCsv'
  | 'instrumentScheduleCsv'
  | 'channelHookupCsv'
  | 'cueSheetCsv'
  | 'cableScheduleCsv'
  | 'cableDiagramsSvg'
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

function labeledAssets(entries: readonly BundleAssetManifestEntry[]) {
  const names = new Map<string, number>();
  for (const entry of entries) {
    const key = bundleAssetKey(entry.role, entry.name);
    names.set(key, (names.get(key) ?? 0) + 1);
  }
  return entries.map(entry => ({
    entry,
    label: names.get(bundleAssetKey(entry.role, entry.name))! > 1 ? `${entry.name} (${entry.id})` : entry.name,
  }));
}

export function LooseAssetRelink({ name, entries, onOpen, onCancel }: {
  name: string; entries: readonly BundleAssetManifestEntry[];
  onOpen: (files: File[]) => Promise<void>; onCancel: () => void;
}) {
  const picker = useRef<HTMLInputElement>(null);
  const [selected, setSelected] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const open = async () => {
    setBusy(true);
    setError('');
    try { await onOpen(selected); }
    catch (err) { setError(err instanceof Error ? err.message : 'Could not relink show assets.'); }
    finally { setBusy(false); }
  };
  return <DeskDialog title={`Relink assets for ${name}`} onClose={onCancel}>
    <p>Choose the original files for this show. Missing optional assets open as placeholders.</p>
    <ul>{labeledAssets(entries).map(({ entry, label }) => <li key={bundleAssetKey(entry.role, entry.id)}>
      {label} · {entry.role} · {entry.required ? 'Required' : 'Optional'}
    </li>)}</ul>
    {selected.length > 0 && <p>Selected {selected.map(file => file.name).join(', ')}</p>}
    <div className="file-actions">
      <button disabled={busy} onClick={() => picker.current?.click()}>Choose asset files…</button>
      <button disabled={busy} onClick={() => void open()}>Open show</button>
      <button onClick={onCancel}>Cancel</button>
    </div>
    <input type="file" hidden multiple ref={picker} aria-label="Choose asset files" onChange={event => {
      const files = Array.from(event.target.files ?? []);
      if (files.length) { setSelected(files); setError(''); }
      event.target.value = '';
    }}/>
    {error && <p role="alert">{error}</p>}
  </DeskDialog>;
}

export function ShowFiles({ name, media, stage, timeline, missing, bundleAssets, trajectoryAssets, onReplaceAsset, gdtf, cueNames, lastMvrSummary, onViewMvrReport, onOpen, onOpenInViewer, onWalkInVr, onOpenMvrXchange, onExample, onSave, onRelink, onError, onClose, rigExportIssue, localDesign, focusAction, recentFiles, onOpenRecent }: {
  name: string; media: ShowMedia; stage?: NativeStage; timeline?: ShowTimeline; missing: string[]; cueNames: Map<string, string>;
  bundleAssets?: { entries: readonly BundleAssetManifestEntry[]; availableDigests: readonly string[] };
  trajectoryAssets?: readonly SpectacleTrajectoryAsset[];
  onReplaceAsset?: (entry: BundleAssetManifestEntry, file: File, relink: boolean) => Promise<void>;
  gdtf?: {
    rig: RigConfig;
    bindings: ReadonlyMap<string, GdtfPersonalityBinding>;
    modes: (spec: string) => readonly string[];
    prepare: (file: File) => Promise<GdtfAttachment>;
    apply: (key: string, spec: string, mode: string, attachment?: GdtfAttachment) => void;
  };
  lastMvrSummary?: { fileName: string; warnings: number; blocks: number };
  onViewMvrReport?: () => void;
  onOpenMvrXchange?: () => void;
  onOpen: (file: File | (() => Promise<File>), label?: string) => Promise<boolean>; onOpenInViewer?: (file: File) => Promise<boolean>; onWalkInVr?: () => void | Promise<void>; onSave: (action: FileAction, visibleOnly?: boolean) => Promise<void>;
  onExample: (name: ShowExample) => Promise<boolean>;
  onRelink: (files: File[]) => string; onError?: (message: string) => void; onClose: () => void;
  rigExportIssue?: string;
  focusAction?: 'open';
  recentFiles?: ReadonlyArray<{ id: string; displayName: string; title: string }>;
  onOpenRecent?: (recentId: string) => Promise<boolean>;
  localDesign?: {
    notice?: string; restore?: () => boolean | Promise<boolean>; previous?: () => boolean | Promise<boolean>; adopt?: () => void; retry?: () => void;
    recoveryDownload?: { name: string; download: () => void | Promise<void> };
  };
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [page, setPage] = useState(0);
  const [visibleOnly, setVisibleOnly] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const picker = useRef<HTMLInputElement>(null);
  const openBtnRef = useRef<HTMLButtonElement>(null);
  const viewerPicker = useRef<HTMLInputElement>(null);
  const relink = useRef<HTMLInputElement>(null);
  const assetPicker = useRef<HTMLInputElement>(null);
  const gdtfPicker = useRef<HTMLInputElement>(null);
  const chosenAsset = useRef<{ entry: BundleAssetManifestEntry; relink: boolean } | null>(null);
  const [fixtureKey, setFixtureKey] = useState('');
  const [profileSpec, setProfileSpec] = useState('');
  const [profileMode, setProfileMode] = useState('');
  const [attachment, setAttachment] = useState<GdtfAttachment>();
  useEffect(() => {
    if (focusAction === 'open') openBtnRef.current?.focus();
  }, [focusAction]);
  // A window closed during a load must not close the one opened after it.
  const done = () => { if (mounted.current) onClose(); };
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
  const fixtureOptions = useMemo(() => gdtf ? buildDmxPatch(gdtf.rig).rows.flatMap(row => row.units.map(unit => ({
    key: fixtureInterchangeKey(unit.scope, unit.groupId, unit.ordinal),
    label: `${unit.label ?? `${row.group.modelName} #${unit.ordinal + 1}`} · ${formatDmxLabel(unit.universe, unit.start)}`,
  }))) : [], [gdtf?.rig]);
  const selectedFixture = fixtureOptions.find(option => option.key === fixtureKey) ?? fixtureOptions[0];
  const binding = selectedFixture && gdtf?.bindings.get(selectedFixture.key);
  const spec = attachment?.asset.entry.name || profileSpec || binding?.spec || '';
  const profileOptions = new Map(BUNDLED_GDTF_PROFILES.map(profile => [profile.spec, profile.label]));
  for (const entry of bundleAssets?.entries ?? []) if (isGdtfBundleAsset(entry)) {
    profileOptions.set(entry.name, entry.name);
  }
  if (spec && !profileOptions.has(spec)) profileOptions.set(spec, spec);
  const modes = attachment ? attachment.summary.modes.map(mode => mode.name) : spec ? gdtf?.modes(spec) ?? [] : [];
  const selectableModes = [...new Set(modes.filter(mode => mode && mode.length <= 512))];
  const mode = profileMode || (spec === binding?.spec && binding.mode ? binding.mode : selectableModes[0] ?? '');
  const repairEntry = binding && bundleAssets?.entries.find(entry =>
    isGdtfBundleAsset(entry) && gdtfSpecKey(entry.name) === gdtfSpecKey(binding.spec));
  const attachedAssets = new Map(bundleAssets?.entries.map(entry => [bundleAssetKey(entry.role, entry.id), entry]));
  const displayedAssets = new Map(attachedAssets);
  for (const asset of trajectoryAssets ?? []) {
    const key = bundleAssetKey(asset.role, asset.id);
    const attached = attachedAssets.get(key);
    if (attached?.sha256 !== asset.sha256 || attached.bytes !== asset.bytes) displayedAssets.set(key, trajectoryAttachment(asset));
  }
  return <DeskDialog title="Show files" onClose={onClose}>
    <p className="file-show-name">{name}</p>
    <div className="file-actions">
      <button ref={openBtnRef} disabled={busy} onClick={() => picker.current?.click()}>Open show or rig…</button>
      {onOpenInViewer && <button disabled={busy} onClick={() => viewerPicker.current?.click()}>Open in viewer…</button>}
      {onWalkInVr && <button disabled={busy} data-testid="show-files-walk-vr" onClick={() => void job(async () => { await onWalkInVr(); })}>Walk this stage in VR</button>}
      <button disabled={busy} onClick={() => void job(() => onSave('sfshow'))}>Save show (.sfshow)</button>
      <button disabled={busy} onClick={() => void job(() => onSave('show'))}>Save show JSON</button>
      {bundleAssets && bundleAssets.entries.length > 0 && <button disabled={busy} onClick={() => void job(() => onSave('loose-show'))}>Save loose show + assets</button>}
      <button disabled={busy} onClick={() => void job(() => onSave('bundle'))}>Save show bundle</button>
      <button disabled={busy} onClick={() => void job(() => onSave('template'))}>Save production template</button>
      {onOpenMvrXchange && <button disabled={busy} onClick={onOpenMvrXchange}>MVR-xchange</button>}
      <input type="file" hidden ref={picker} accept=".sfshow,.json,.zip,.mvr,application/json,application/zip" aria-label="Open show file"
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void job(async () => { if (await onOpen(f, f.name)) done(); }); }}/>
      {onOpenInViewer && <input type="file" hidden ref={viewerPicker} accept=".sfshow,.json,.zip,application/json,application/zip" aria-label="Open show in viewer"
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void job(async () => { if (await onOpenInViewer(f)) done(); }); }}/>}
    </div>
    <p>Portable <code>.sfshow</code> files and <code>.stageforge.zip</code> show bundles include the rig, cues, linked media and attached assets for offline use. Production templates (<code>.stageforge.template.zip</code>) save reusable rigs, stages and embedded assets, and mint fresh IDs each time they open.</p>
    {Boolean(trajectoryAssets?.length) && <p>Show JSON stores trajectory references. Save a bundle to include the drone trajectory files.</p>}
    {recentFiles && recentFiles.length > 0 && onOpenRecent && <>
      <h3>Recent shows</h3>
      <div className="file-actions">
        {recentFiles.slice(0, 6).map(item => (
          <button key={item.id} disabled={busy} onClick={() => void job(async () => { if (await onOpenRecent(item.id)) done(); })}>
            {item.title || item.displayName} <small>{item.displayName}</small>
          </button>
        ))}
      </div>
    </>}
    {localDesign && <>
      <h3>Local design</h3>
      {localDesign.notice && <p role="status">{localDesign.notice}</p>}
      <div className="file-actions">
        {localDesign.restore && <button disabled={busy} onClick={() => void job(async () => { if (await localDesign.restore?.()) done(); })}>Restore saved design</button>}
        {localDesign.previous && <button disabled={busy} onClick={() => void job(async () => { if (await localDesign.previous?.()) done(); })}>Restore previous design</button>}
        {localDesign.adopt && <button disabled={busy} onClick={localDesign.adopt}>Save as local design</button>}
        {localDesign.retry && <button disabled={busy} onClick={localDesign.retry}>Retry local design save</button>}
        {localDesign.recoveryDownload && <button disabled={busy} onClick={() => void job(async () => { await localDesign.recoveryDownload?.download(); })}>
          Download unsaved design JSON · {localDesign.recoveryDownload.name}
        </button>}
      </div>
    </>}
    <div className="file-actions">
      <button disabled={busy} onClick={() => void job(async () => { if (await onExample('amber-walk-on')) done(); })}>Open Amber Walk-on example</button>
      <button disabled={busy} onClick={() => void job(async () => { if (await onExample('split-rig')) done(); })}>Open Split Rig rehearsal</button>
      <button disabled={busy} onClick={() => void job(async () => { if (await onExample('steamboat-willie')) done(); })}>Open Steamboat Willie example</button>
      <button disabled={busy} onClick={() => void job(async () => { if (await onExample('deep-house')) done(); })}>Open Deep House rehearsal</button>
      <button disabled={busy} data-testid="show-files-open-lagoon-nocturne" onClick={() => void job(async () => {
        if (await onOpen(() => import('../spectacle/shows/lagoonNocturne/lagoonShow').then((m) => m.createLagoonShowFile('lagoon-nocturne')), 'Lagoon Nocturne')) done();
      })}>Open Lagoon Nocturne (360 s flagship)</button>
      <button disabled={busy} data-testid="show-files-open-blank-lagoon" onClick={() => void job(async () => {
        if (await onOpen(() => import('../spectacle/shows/lagoonNocturne/lagoonShow').then((m) => m.createLagoonShowFile('blank-lagoon')), 'Blank Lagoon Canvas')) done();
      })}>Open Blank Lagoon Canvas</button>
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
    {displayedAssets.size > 0 && <>
      <h3>Attached assets</h3>
      <ul>{labeledAssets([...displayedAssets.values()]).map(({ entry, label }) => {
        const key = bundleAssetKey(entry.role, entry.id);
        const relinkAsset = attachedAssets.get(key) !== entry || !bundleAssets?.availableDigests.includes(entry.sha256);
        const trajectory = entry.role === 'drone-trajectory';
        return <li key={key}>
          {label} · {entry.role}{relinkAsset ? (trajectory ? ' · Missing trajectory' : ' · Missing optional asset (placeholder)') : ''}{' '}
          {onReplaceAsset && (relinkAsset || (!trajectory && entry.role !== 'venue-prop-glb')) && <button disabled={busy} onClick={() => {
            chosenAsset.current = { entry, relink: relinkAsset };
            assetPicker.current?.click();
          }}>{relinkAsset ? 'Relink' : 'Replace'} {label}…</button>}
        </li>;
      })}</ul>
      <input type="file" hidden ref={assetPicker} aria-label="Choose replacement asset" onChange={event => {
        const file = event.target.files?.[0];
        const choice = chosenAsset.current;
        event.target.value = '';
        chosenAsset.current = null;
        if (file && choice && onReplaceAsset) void job(() => onReplaceAsset(choice.entry, file, choice.relink));
      }}/>
    </>}
    {gdtf && selectedFixture && <>
      <h3>GDTF personalities</h3>
      <label>GDTF fixture <select aria-label="GDTF fixture" value={selectedFixture.key} disabled={busy}
        onChange={event => { setFixtureKey(event.target.value); setProfileSpec(''); setProfileMode(''); setAttachment(undefined); }}>
        {fixtureOptions.map(option => <option key={option.key} value={option.key}>{option.label}</option>)}
      </select></label>
      {binding && <p role="status">
        {binding.spec} · {binding.mode || 'Default mode'} · {binding.status}
        {binding.reason && ` · ${binding.reason}`}
        {binding.omittedFeatures.length > 0 && ` Omits ${binding.omittedFeatures.join(', ')}.`}
        {(binding.status === 'missing' || binding.status === 'corrupt') && ' Relink the profile to restore preview.'}
      </p>}
      <div className="file-actions">
        <label>GDTF profile <select aria-label="GDTF profile" value={spec} disabled={busy}
          onChange={event => { setProfileSpec(event.target.value); setProfileMode(''); setAttachment(undefined); }}>
          <option value="" disabled>Select a profile</option>
          {[...profileOptions].map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        <label>GDTF mode <select aria-label="GDTF mode" value={mode} disabled={busy || !selectableModes.length}
          onChange={event => setProfileMode(event.target.value)}>
          <option value="" disabled>Select a mode</option>
          {mode && !selectableModes.includes(mode) && <option value={mode}>{mode}</option>}
          {selectableModes.map(value => <option key={value} value={value}>{value}</option>)}
        </select></label>
        <button disabled={busy} onClick={() => gdtfPicker.current?.click()}>
          {binding?.status === 'missing' && !repairEntry ? 'Relink GDTF profile…' : 'Choose GDTF profile…'}
        </button>
        <input type="file" hidden ref={gdtfPicker} aria-label="Choose GDTF profile" accept=".gdtf" onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void job(async () => {
            const prepared = await gdtf.prepare(file);
            setAttachment(prepared);
            setProfileMode('');
          });
        }}/>
        <button disabled={busy || !selectableModes.includes(mode) || (!attachment && spec === binding?.spec && mode === binding.mode)}
          onClick={() => void job(async () => {
            gdtf.apply(selectedFixture.key, spec, mode, attachment);
            setAttachment(undefined);
            setProfileSpec('');
            setProfileMode('');
          })}>Apply GDTF personality</button>
      </div>
    </>}
    {(timeline || actions.length > 0) && <details className="take-list"><summary>Recorded actions · {timecode(takeDuration)} · {actions.length} events</summary>
      <ol>{actions.slice(page * 30, (page + 1) * 30).map((e, i) =>
        <li key={i}><time>{timecode(e.atMs)}</time><span>{e.text}</span></li>)}</ol>
      {actions.length > 30 && <div className="file-actions"><button disabled={!page} onClick={() => setPage(page - 1)}>Previous actions</button>
        <button disabled={(page + 1) * 30 >= actions.length} onClick={() => setPage(page + 1)}>Next actions</button></div>}
    </details>}
    <h3>Exchange formats</h3>
    <label>Drawing export scope
      <select value={visibleOnly ? 'visible' : 'full'} onChange={event => setVisibleOnly(event.target.value === 'visible')}>
        <option value="full">Full show</option>
        <option value="visible">Visible only</option>
      </select>
    </label>
    <p>Scope applies to MVR, DXF, SVG and custom fields CSV.</p>
    {visibleOnly && <p>Visible-only MVR omits native StageForge show data and imported extras. Save a Show Bundle for full recovery.</p>}
    <div className="file-formats">{([['mvr','Rig for consoles and visualizers','MVR'],['dxf','CAD plan','DXF'],['svg','Stage plan','SVG'],['fieldsCsv','Custom fields','CSV'],['glb','3D scene','GLB'],['glbStage','3D stage, no room','GLB'],['csv','DMX channel patch','CSV'],['patchSheetCsv','Patch sheet (per unit)','CSV'],['instrumentScheduleCsv','Instrument schedule','CSV'],['channelHookupCsv','Channel hookup','CSV'],['cueSheetCsv','Cue sheet','CSV'],['cableScheduleCsv','Cable schedule','CSV'],['cableDiagramsSvg','Cable diagrams','SVG'],['inventoryCsv','Equipment list','CSV'],['riggingPowerCsv','Rigging & power report','CSV'],['rig','Rig only','JSON']] as const).map(([kind, label, extension]) =>
      <button key={kind} disabled={busy || (kind === 'rig' && Boolean(rigExportIssue))} onClick={() => void job(() => onSave(kind, visibleOnly))}>{label} <small>{extension}</small></button>)}</div>
    <p>3D scene has the room, rig, set and screens. 3D stage leaves the room out, so other 3D apps see only the stage. Audience and lighting preview are excluded.</p>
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
