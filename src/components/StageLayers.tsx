import { useMemo, useState, type FormEvent } from 'react';
import { fixtureInterchangeKey } from '../data/dmxPatch';
import { editFixtureUnit } from '../data/fixturePlacement';
import {
  EMPTY_ORGANIZATION, MAX_ORGANIZATION_BYTES, MAX_ORGANIZATION_DEFINITIONS, MAX_ORGANIZATION_MEMBERS,
  ORGANIZATION_NAME, ORGANIZATION_UUID, organizationObjects, organizationView,
  type LayerView, type LayerViewAction, type StageMembership, type StageOrganization,
} from '../data/stageOrganization';
import { ensureNativeStage } from '../data/studioGeometry';
import { LayerViewControls } from './LayerViewportMenu';
import { StageFields } from './StageFields';
import type { NativeStage } from '../data/showFile';
import type { RigConfig } from '../types/show';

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
  const layer = organization.layers.find(entry => entry.id === definitionId);
  const definition = layer ?? organization.classes.find(entry => entry.id === definitionId);
  const parents = new Map(organization.layers.map(entry => [entry.id, entry.parentId]));
  function canParent(id: string) {
    for (let current: string | undefined = id; current; current = parents.get(current)) {
      if (current === layer?.id) return false;
    }
    return true;
  }
  const objects = useMemo(() => organizationObjects(rig, stage), [rig, stage]);
  const access = useMemo(() => organizationView(organization, view), [organization, view]);
  const available = objects.filter(entry => !access.hidden.has(entry.key) && !access.locked.has(entry.key));
  const object = available.find(entry => entry.key === selection);
  const member = object && access.members.get(object.key);
  function commit(next: StageOrganization, nextRig = rig) {
    if (new TextEncoder().encode(JSON.stringify(next)).length > MAX_ORGANIZATION_BYTES) {
      onError('Show organization exceeds the 512 KiB limit.');
      return false;
    }
    return onCommit(nextRig, { ...ensureNativeStage(nextRig, stage),
      organization: next.layers.length || next.classes.length || next.members.length ? next : undefined });
  }
  function setParent(parentId: string) {
    if (!layer || (parentId && (!parents.has(parentId) || !canParent(parentId)))) return;
    const layers = organization.layers.map(entry => entry.id === layer.id
      ? { ...entry, parentId: parentId || undefined } : entry);
    commit({ ...organization, layers });
  }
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
    if (!object) return false;
    const members = organization.members.filter(entry => entry.object !== object.key);
    const next = { ...member, ...change, object: object.key };
    let nextRig = rig;
    if (next.layerId || next.classIds?.length || next.fields) {
      if (members.length >= MAX_ORGANIZATION_MEMBERS) {
        onError('This show has reached its organization membership limit.');
        return false;
      }
      const unit = object.fixture;
      if (unit && !ORGANIZATION_UUID.test(unit.unitId)) {
        const legacy = fixtureInterchangeKey(unit.patch.scope, unit.group.id, unit.index);
        nextRig = editFixtureUnit(rig, unit, {}, legacyFixtureUuids?.[legacy]);
        const newUnit = organizationObjects(nextRig, stage).find(entry =>
          entry.fixture?.patch.groupKey === unit.patch.groupKey && entry.fixture.index === unit.index);
        if (!newUnit) {
          onError('The fixture could not be assigned a durable ID.');
          return false;
        }
        next.object = newUnit.key;
      }
      members.push(next);
    }
    if (!commit({ ...organization, members }, nextRig)) return false;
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
            {layer && <label className="block">Parent layer
              <select value={layer.parentId ?? ''} onChange={event => setParent(event.target.value)}>
                <option value="">No parent layer</option>
                {organization.layers.map((entry, index) => canParent(entry.id) &&
                  <option key={entry.id} value={entry.id}>{entry.name} ({index + 1})</option>)}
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
            <StageFields key={object.key} fields={member?.fields} onChange={fields => editMember({ fields })} onError={onError} />
          </>
        )}
      </div>
    </details>
  );
}
