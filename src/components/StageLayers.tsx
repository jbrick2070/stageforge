import { useId, useMemo, useState, type FormEvent } from 'react';
import { fixtureInterchangeKey } from '../data/dmxPatch';
import { editFixtureUnit } from '../data/fixturePlacement';
import {
  EMPTY_ORGANIZATION, MAX_ORGANIZATION_DEFINITIONS, MAX_ORGANIZATION_MEMBERS,
  checkCustomFields, checkOrganization, ORGANIZATION_NAME, ORGANIZATION_UUID, organizationObjects, organizationView,
  type CustomFieldValue, type LayerView, type LayerViewAction, type StageMembership, type StageOrganization,
} from '../data/stageOrganization';
import { buildStageOverlay, type StageOverlay } from '../data/stageOverlay';
import { ensureNativeStage, identifyStageLayout } from '../data/studioGeometry';
import type { NativeStage } from '../data/showFile';
import type { RigConfig } from '../types/show';

export function LayerViewControls({ organization, view, onView, readOnly = false, flat = false }: {
  organization?: StageOrganization;
  view: LayerView;
  onView: LayerViewAction;
  readOnly?: boolean;
  flat?: boolean;
}) {
  if (!organization || (!organization.layers.length && !organization.classes.length)) return null;
  const controls = (['layers', 'classes'] as const).map(kind => organization[kind].length > 0 && (
    <fieldset key={kind} className="space-y-1 py-1">
      <legend>{kind === 'layers' ? 'Layers' : 'Classes'}</legend>
      {organization[kind].map((entry, index) => (
        <div key={entry.id} className="flex flex-wrap items-center gap-x-2">
          <span>{entry.name}</span>
          <label><input type="checkbox" checked={!!view[entry.id]?.hidden}
            aria-label={`Hide ${kind === 'layers' ? 'layer' : 'class'} ${index + 1}: ${entry.name}`}
            onChange={event => onView(entry.id, 'hidden', event.target.checked)} /> Hide</label>
          {!readOnly && <label><input type="checkbox" checked={!!view[entry.id]?.locked}
            aria-label={`Lock ${kind === 'layers' ? 'layer' : 'class'} ${index + 1}: ${entry.name}`}
            onChange={event => onView(entry.id, 'locked', event.target.checked)} /> Lock</label>}
        </div>
      ))}
    </fieldset>
  ));
  return flat ? <>{controls}</> : (
    <details>
      <summary className="cursor-pointer">Local layer visibility{readOnly ? '' : ' and locks'}</summary>
      {controls}
    </details>
  );
}

function CustomFields({ fields = {}, onChange, onError }: {
  fields?: Record<string, CustomFieldValue>;
  onChange: (fields: Record<string, CustomFieldValue>) => boolean | void;
  onError: (message: string) => void;
}) {
  const [key, setKey] = useState('');
  const [type, setType] = useState('string');
  const [value, setValue] = useState('');
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    let field: CustomFieldValue = value;
    if (type === 'number') {
      if (!/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())) {
        return onError('Enter a decimal number for the custom field.');
      }
      field = Number(value);
    } else if (type === 'boolean') {
      field = value === 'true';
    }
    if (onChange({ ...fields, [key]: field })) {
      setKey('');
      setValue(type === 'boolean' ? 'false' : '');
    }
  }
  return <fieldset className="space-y-1">
    <legend>Custom fields</legend>
    {Object.keys(fields).sort().map(name => <div key={name} className="flex flex-wrap items-center gap-1">
      <span className="break-all">{name} = {String(fields[name])}</span>
      <button type="button" aria-label={`Edit field ${name}`} onClick={() => {
        setKey(name); setType(typeof fields[name]); setValue(String(fields[name]));
      }}>Edit</button>
      <button type="button" aria-label={`Remove field ${name}`} onClick={() =>
        onChange(Object.fromEntries(Object.entries(fields).filter(([field]) => field !== name)))}>Remove</button>
    </div>)}
    <form onSubmit={submit} className="space-y-1">
      <label className="block">Field key<input value={key} maxLength={32} onChange={event => setKey(event.target.value)} /></label>
      <label className="block">Field type<select aria-label="Field type" value={type} onChange={event => {
        setType(event.target.value); setValue(event.target.value === 'boolean' ? 'false' : '');
      }}>
        <option value="string">Text</option><option value="number">Number</option><option value="boolean">Boolean</option>
      </select></label>
      <label className="block">Field value{type === 'boolean'
        ? <select aria-label="Field value" value={value} onChange={event => setValue(event.target.value)}><option value="false">False</option><option value="true">True</option></select>
        : <input value={value} maxLength={512} onChange={event => setValue(event.target.value)} />}
      </label>
      <button disabled={!key} type="submit">Set field</button>
    </form>
  </fieldset>;
}

export function StageLayers({ rig, stage, view, onView, onCommit, legacyFixtureUuids, onError }: {
  rig: RigConfig;
  stage?: NativeStage;
  view: LayerView;
  onView: LayerViewAction;
  onCommit: (rig: RigConfig, stage: NativeStage) => boolean;
  legacyFixtureUuids?: Readonly<Record<string, string>>;
  onError: (message: string) => void;
}) {
  const [selection, setSelection] = useState('');
  const [layerName, setLayerName] = useState('');
  const [className, setClassName] = useState('');
  const [definitionId, setDefinitionId] = useState('');
  const organization = stage?.organization ?? EMPTY_ORGANIZATION;
  const definitionKind = organization.layers.some(layer => layer.id === definitionId) ? 'layers' : 'classes';
  const definition = organization[definitionKind].find(entry => entry.id === definitionId);
  const objects = useMemo(() => organizationObjects(rig, stage, 'authored'), [rig, stage]);
  const access = useMemo(() => organizationView(organization, view), [organization, view]);
  const available = objects.filter(entry => !access.hidden.has(entry.key) && !access.locked.has(entry.key));
  const object = available.find(entry => entry.key === selection);
  const member = object && access.members.get(object.key);
  const commit = (next: StageOrganization, nextRig = rig, sourceStage = stage) => {
    const nextStage = { ...ensureNativeStage(nextRig, sourceStage),
      organization: next.layers.length || next.classes.length || next.members.length ? next : undefined };
    try {
      if (nextStage.organization) checkOrganization(next, nextRig, nextStage);
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Invalid organization.');
      return false;
    }
    return onCommit(nextRig, nextStage);
  };
  function validName(input: string) {
    const name = input.trim();
    if (ORGANIZATION_NAME.test(name) && [...name].length <= 80) return name;
    onError('Enter a name of up to 80 characters without control characters.');
    return undefined;
  }
  function add(kind: 'layers' | 'classes', input: string) {
    const name = validName(input);
    if (!name) return;
    if (commit({ ...organization, [kind]: [...organization[kind], { id: crypto.randomUUID().toUpperCase(), name }] })) {
      if (kind === 'layers') setLayerName('');
      else setClassName('');
    }
  }
  function rename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!definition) return;
    const name = validName(String(new FormData(event.currentTarget).get('name') ?? ''));
    if (name && name !== definition.name) {
      commit({ ...organization, [definitionKind]: organization[definitionKind].map(entry =>
        entry.id === definition.id ? { ...entry, name } : entry) });
    }
  }
  function removeDefinition() {
    if (!definition) return;
    const { id } = definition;
    const parent = organization.layers.find(entry => entry.id === id)?.parentId;
    const next = {
      layers: organization.layers.filter(entry => entry.id !== id).map(entry =>
        entry.parentId === id ? { ...entry, parentId: parent } : entry),
      classes: organization.classes.filter(entry => entry.id !== id),
      members: organization.members.map(member => ({
        ...member,
        ...(member.layerId === id ? { layerId: undefined } : {}),
        ...(member.classIds?.includes(id) ? { classIds: member.classIds.filter(tag => tag !== id) } : {}),
      })).filter(member => member.layerId || member.classIds?.length || member.fields),
    };
    if (commit(next)) setDefinitionId('');
  }
  function editMember(change: Partial<StageMembership>) {
    if (!object) return;
    const members = organization.members.filter(entry => entry.object !== object.key);
    const next = { ...member, ...change, object: object.key };
    let nextRig = rig;
    let nextStage = stage;
    if (next.layerId || next.classIds?.length || next.fields) {
      if (members.length >= MAX_ORGANIZATION_MEMBERS) return onError('This show has reached its organization membership limit.');
      const unit = object.fixture;
      if (unit && !ORGANIZATION_UUID.test(unit.unitId)) {
        const legacy = fixtureInterchangeKey(unit.patch.scope, unit.group.id, unit.index);
        nextRig = editFixtureUnit(rig, unit, {}, legacyFixtureUuids?.[legacy]);
        const newUnit = organizationObjects(nextRig, stage).find(entry =>
          entry.fixture?.patch.groupKey === unit.patch.groupKey && entry.fixture.index === unit.index);
        if (!newUnit) return onError('The fixture could not be assigned a durable ID.');
        next.object = newUnit.key;
      }
      if (object.legacyLayout) {
        const { kind, index } = object.legacyLayout;
        nextStage = identifyStageLayout(stage, nextRig, legacyFixtureUuids, object.legacyLayout);
        const id = nextStage?.layout?.[kind]?.[index]?.id;
        if (!id) return onError('The layout object could not be assigned a durable ID.');
        const prefixes = { trusses: 'span:', props: 'prop:', hangs: 'hang:' };
        next.object = prefixes[kind] + id;
      }
      members.push(next);
    }
    if (!commit({ ...organization, members }, nextRig, nextStage)) return false;
    setSelection(next.object);
    return true;
  }
  return (
    <details className="rounded bg-white/5 p-2 text-xs">
      <summary className="cursor-pointer">Layers and classes</summary>
      <div className="space-y-2 py-2">
        <label className="block">Layer name<input value={layerName} onChange={event => setLayerName(event.target.value)} maxLength={160} /></label>
        <button type="button" disabled={!layerName.trim() || organization.layers.length >= MAX_ORGANIZATION_DEFINITIONS}
          onClick={() => add('layers', layerName)}>Add layer</button>
        <label className="block">Class name<input value={className} onChange={event => setClassName(event.target.value)} maxLength={160} /></label>
        <button type="button" disabled={!className.trim() || organization.classes.length >= MAX_ORGANIZATION_DEFINITIONS}
          onClick={() => add('classes', className)}>Add class</button>
        {organization.layers.length + organization.classes.length > 0 && (
          <>
            <label className="block">Manage layer or class
              <select aria-label="Manage layer or class" value={definition?.id ?? ''} onChange={event => setDefinitionId(event.target.value)}>
                <option value="">Select a layer or class</option>
                {(['layers', 'classes'] as const).map(kind => <optgroup key={kind} label={kind === 'layers' ? 'Layers' : 'Classes'}>
                  {organization[kind].map((entry, index) =>
                    <option key={entry.id} value={entry.id}>{entry.name} ({index + 1})</option>)}
                </optgroup>)}
              </select>
            </label>
            {definition && <form key={definition.id + definition.name} onSubmit={rename} className="space-y-1">
              <label className="block">Display name<input name="name" defaultValue={definition.name} maxLength={160} /></label>
              <button type="submit">Rename</button>
              <button type="button" onClick={removeDefinition}>Remove {definitionKind === 'layers' ? 'layer' : 'class'}</button>
            </form>}
            {definition && definitionKind === 'layers' && <label className="block">Parent layer
              <select aria-label="Parent layer" value={organization.layers.find(layer => layer.id === definition.id)?.parentId ?? ''} onChange={event => {
                const parentId = event.target.value || undefined;
                commit({ ...organization, layers: organization.layers.map(layer =>
                  layer.id === definition.id ? { ...layer, parentId } : layer) });
              }}>
                <option value="">No parent</option>
                {organization.layers.map((entry, index) => entry.id !== definition.id &&
                  <option value={entry.id} key={entry.id}>{entry.name} ({index + 1})</option>)}
              </select>
            </label>}
            <LayerViewControls organization={organization} view={view} onView={onView} />
          </>
        )}
        <label className="block">Organization object
          <select aria-label="Organization object" value={object?.key ?? ''} onChange={event => setSelection(event.target.value)}>
            <option value="">Select an object</option>
            {available.map(entry => <option key={entry.key} value={entry.key}>{entry.label}</option>)}
          </select>
        </label>
        {object && (
          <>
            <label className="block">Primary layer
              <select aria-label="Primary layer" value={member?.layerId ?? ''} onChange={event => editMember({ layerId: event.target.value || undefined })}>
                <option value="">No authored layer</option>
                {organization.layers.map((entry, index) => (
                  <option key={entry.id} value={entry.id}>{entry.name} ({index + 1})</option>
                ))}
              </select>
            </label>
            {organization.classes.map((entry, index) => (
              <label key={entry.id} className="block">
                <input type="checkbox" checked={member?.classIds?.includes(entry.id) ?? false}
                  aria-label={`Assign class ${index + 1}: ${entry.name}`}
                  disabled={(member?.classIds?.length ?? 0) >= 16 && !member?.classIds?.includes(entry.id)}
                  onChange={event => editMember({ classIds: event.target.checked
                    ? [...(member?.classIds ?? []), entry.id]
                    : member?.classIds?.filter(id => id !== entry.id) })} /> {entry.name} ({index + 1})
              </label>
            ))}
            <CustomFields key={object.key} fields={member?.fields} onError={onError} onChange={fields => {
              try {
                checkCustomFields(fields);
                return editMember({ fields: Object.keys(fields).length ? fields : undefined });
              } catch (error) {
                if (error instanceof Error) onError(error.message);
              }
            }} />
          </>
        )}
      </div>
    </details>
  );
}

export function StageOverlayControls({ organization, overlay, onOverlay, legend }: {
  organization?: StageOrganization;
  overlay: StageOverlay;
  onOverlay: (overlay: StageOverlay) => void;
  legend?: ReturnType<typeof buildStageOverlay>['legend'];
}) {
  const keys = useMemo(() => [...new Set(organization?.members.flatMap(member => Object.keys(member.fields ?? {})))].sort(), [organization]);
  const suggestions = useId();
  return <div className="space-y-1 rounded bg-white/5 p-2 text-xs">
    <label className="block">Display colors <select aria-label="Display colors" value={overlay.mode} onChange={event =>
      onOverlay({ mode: event.target.value as StageOverlay['mode'], field: overlay.field || keys[0] })}>
      <option value="off">Off</option><option value="layer">Layer</option><option value="class">Primary class</option>
      <option value="universe">DMX universe</option><option value="field">Custom field</option><option value="model">Fixture model</option>
      <option value="phase">Power phase</option><option value="weight">Catalogue weight</option><option value="patch">Patch status</option>
    </select></label>
    {overlay.mode === 'field' && <label className="block">Overlay field
      <input aria-label="Overlay field" list={suggestions} maxLength={32} value={overlay.field ?? ''} onChange={event =>
        onOverlay({ mode: 'field', field: event.target.value || undefined })} />
      <datalist id={suggestions}>
        {keys.slice(0, 64).map(key => <option key={key} value={key} />)}
      </datalist>
    </label>}
    {legend && <ul aria-label="Display color legend" className="max-h-32 overflow-auto">
      {legend.map(entry => <li key={entry.key} className="break-all">
        <span aria-hidden="true" className="mr-1 inline-block size-2.5 rounded-full" style={{ background: entry.color }} />{entry.label}
      </li>)}
    </ul>}
  </div>;
}

export function LayerViewportMenu({ rig, stage, overlay, onOverlay, ...props }: Omit<Parameters<typeof LayerViewControls>[0], 'organization'> & {
  rig: RigConfig;
  stage?: NativeStage;
  overlay: StageOverlay;
  onOverlay: (overlay: StageOverlay) => void;
}) {
  const legend = useMemo(() => overlay.mode === 'off' ? undefined :
    buildStageOverlay(rig, stage, props.view, overlay).legend, [rig, stage, props.view, overlay]);
  return (
    <details className="layer-viewport-menu relative">
      <summary className="transport-btn cursor-pointer list-none">Layers</summary>
      <section aria-label="Stage layers" className="audio-popover layer-viewport-panel right-0 max-h-[60vh] overflow-auto">
        <LayerViewControls {...props} organization={stage?.organization} flat />
        <StageOverlayControls organization={stage?.organization} overlay={overlay} onOverlay={onOverlay} legend={legend} />
      </section>
    </details>
  );
}
