import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import type { RigConfig } from '../types/show';
import { fixtureInterchangeKey, fixtureUnitOverride } from '../data/dmxPatch';
import { isLogicalDmxUniverse, LOGICAL_DMX_UNIVERSES } from '../data/dmxUniverses';
import { editFixtureUnit, localFixturePose, supportsFixtureFocus, type FixturePlacement } from '../data/fixturePlacement';
import { focusMarks } from '../engine/focusAim';

const degrees = 180 / Math.PI;
const axes = ['x', 'y', 'z', 'yaw'] as const;
const positionLabels = { x: 'Fixture X (m)', y: 'Fixture Y (m)', z: 'Fixture Z (m)', yaw: 'Fixture yaw (°)' };
export const fixtureUnitSelectionKey = (unit: FixturePlacement) => fixtureInterchangeKey(unit.patch.scope, unit.group.id, unit.index);
const keyFor = fixtureUnitSelectionKey;
const control = 'min-w-0 w-full rounded border border-white/15 bg-zinc-900 px-2 py-1 text-zinc-100';

interface EditorProps {
  rig: RigConfig;
  units: readonly FixturePlacement[];
  legacyFixtureUuids?: Readonly<Record<string, string>>;
  initialUnitId?: string;
  selectedKey?: string;
  onSelectKey?: (key: string) => void;
  displayUnit?: 'm' | 'ft';
  onChange: (rig: RigConfig) => void;
}

export function FixtureUnitEditor({
  rig, units, legacyFixtureUuids, initialUnitId, selectedKey, onSelectKey, displayUnit = 'm', onChange,
}: EditorProps) {
  const selectId = useId();
  const select = useRef<HTMLSelectElement>(null);
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const [initialKey] = useState(() => {
    const initial = initialUnitId ? units.find(unit => unit.unitId === initialUnitId) : undefined;
    return initial ? keyFor(initial) : '';
  });
  const [internalSelected, setInternalSelected] = useState(initialKey);
  const controlled = selectedKey !== undefined;
  const selected = controlled ? selectedKey : internalSelected;
  const setSelected = (next: string) => {
    if (!controlled) setInternalSelected(next);
    onSelectKey?.(next);
  };
  const unit = units.find(item => keyFor(item) === selected);
  useEffect(() => {
    if (!initialKey) return;
    select.current?.focus();
  }, [initialKey]);
  useEffect(() => {
    if (controlled && selected && detailsRef.current) detailsRef.current.open = true;
  }, [controlled, selected]);
  if (!units.length) return null;
  const names = new Map(rig.trussPods.map(pod => [pod.id, pod.name]));
  return (
    <details ref={detailsRef} open={initialKey || (controlled && selected) ? true : undefined} className="rounded bg-white/5 px-2 py-1 text-xs">
      <summary className="cursor-pointer">Edit fixture units</summary>
      <div className="py-1">
        <label htmlFor={selectId}>Fixture unit</label>
        <select ref={select} id={selectId} className={control} value={unit ? selected : ''} onChange={event => setSelected(event.target.value)}>
          <option value="">Choose a fixture unit</option>
          {units.map(item => (
            <option key={keyFor(item)} value={keyFor(item)}>
              {names.get(item.podId ?? '') ?? 'Stage floor'} · {item.label ?? item.group.modelName} #{item.index + 1}
            </option>
          ))}
        </select>
      </div>
      {unit && (
        <UnitFields
          key={JSON.stringify([selected, unit.position, unit.yaw, unit.patch, fixtureUnitOverride(unit.group, unit.index)])}
          rig={rig} unit={unit} displayUnit={displayUnit} onChange={onChange} legacyUuid={legacyFixtureUuids?.[selected]}
        />
      )}
    </details>
  );
}

function UnitFields({ rig, unit, displayUnit, onChange, legacyUuid }: {
  rig: RigConfig;
  unit: FixturePlacement;
  displayUnit: 'm' | 'ft';
  onChange: EditorProps['onChange'];
  legacyUuid?: string;
}) {
  const fieldId = useId();
  const [error, setError] = useState('');
  const authored = fixtureUnitOverride(unit.group, unit.index);
  const marks = focusMarks(rig);
  const focusId = unit.focusMarkId ?? '';
  const canFocus = supportsFixtureFocus(unit.group.type);
  const currentPose = { ...unit.position, yaw: unit.yaw * degrees };
  const uuid = authored?.unitId ?? legacyUuid;
  const apply = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const changes: Parameters<typeof editFixtureUnit>[2] = {};
    const label = String(data.get('label') ?? '').trim() || undefined;
    const focusMarkId = data.has('focus') ? String(data.get('focus') ?? '') || undefined : unit.focusMarkId;
    if (label !== unit.label) changes.label = label;
    if (focusMarkId !== unit.focusMarkId) changes.focusMarkId = focusMarkId;

    try {
      if (label && ([...label].length > 256 || /[\u0000-\u001f\u007f]/.test(label))) {
        throw new Error('Enter a fixture label of up to 256 characters without control characters.');
      }
      const world = { x: Number(data.get('x')), y: Number(data.get('y')), z: Number(data.get('z')), yaw: Number(data.get('yaw')) };
      if (data.has('resetPose') && authored?.pose) changes.pose = undefined;
      else if (!data.has('resetPose') && axes.some(axis => world[axis] !== currentPose[axis])) {
        changes.pose = localFixturePose(rig, unit, { ...world, yaw: world.yaw / degrees });
      }

      const universe = Number(data.get('universe'));
      const address = Number(data.get('address'));
      if (data.has('resetPatch')) {
        if (authored?.dmxUniverse !== undefined || authored?.dmxStartChannel !== undefined) {
          changes.dmxUniverse = undefined;
          changes.dmxStartChannel = undefined;
        }
      } else if (universe !== unit.universe || address !== unit.address) {
        if (!isLogicalDmxUniverse(universe) || !Number.isInteger(address) || address < 1 || address > 512) {
          throw new Error('Choose a universe and DMX start channel between 1 and 512.');
        }
        if (universe !== unit.universe) changes.dmxUniverse = universe;
        if (address !== unit.address) changes.dmxStartChannel = address;
      }
      setError('');
      if (Object.keys(changes).length) onChange(editFixtureUnit(rig, unit, changes, legacyUuid));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'The fixture could not be updated.');
    }
  };

  return (
    <form onSubmit={apply} className="space-y-2 py-1">
      <label className="block">Fixture label<input name="label" className={control} maxLength={512} defaultValue={unit.label ?? ''} /></label>
      {uuid && <p className="break-all">Fixture UUID <output>{uuid}</output></p>}
      {unit.fixtureId && <p>Original FixtureID <output>{unit.fixtureId}</output></p>}
      <div className="grid grid-cols-2 gap-2">
        {axes.map(axis => (
          <label key={axis}>
            {positionLabels[axis]}
            <input name={axis} aria-label={positionLabels[axis]} type="number" step="any" required defaultValue={currentPose[axis]} className={control} />
          </label>
        ))}
      </div>
      {displayUnit === 'ft' && (
        <p className="text-[11px] text-zinc-400">
          Feet: X {(unit.position.x * 3.28084).toFixed(2)} ft · Y {(unit.position.y * 3.28084).toFixed(2)} ft · Z {(unit.position.z * 3.28084).toFixed(2)} ft
        </p>
      )}
      {authored?.pose && <label className="block"><input name="resetPose" type="checkbox" /> Use generated position and yaw</label>}
      <div className="grid grid-cols-2 gap-2">
        <div>
          <label htmlFor={fieldId + '-universe'}>Fixture universe</label>
          <select id={fieldId + '-universe'} name="universe" className={control} defaultValue={unit.universe}>
            {LOGICAL_DMX_UNIVERSES.map(universe => <option key={universe} value={universe}>U{universe}</option>)}
          </select>
        </div>
        <label>Fixture DMX start
          <input name="address" aria-label="Fixture DMX start" className={control} type="number" min={1} max={Math.max(512, unit.address)}
            step={1} required defaultValue={unit.address} />
        </label>
      </div>
      {(authored?.dmxUniverse !== undefined || authored?.dmxStartChannel !== undefined) &&
        <label className="block"><input name="resetPatch" type="checkbox" /> Use group patch</label>}
      {(canFocus || focusId) && (
        <div>
          <label htmlFor={fieldId + '-focus'}>Default focus mark</label>
          <select id={fieldId + '-focus'} name="focus" className={control} defaultValue={focusId}>
            <option value="">Desk movement</option>
            {focusId && !canFocus && <option value={focusId}>Unsupported mark ({focusId})</option>}
            {canFocus && focusId && !marks.some(mark => mark.id === focusId) && <option value={focusId}>Missing mark ({focusId})</option>}
            {canFocus && marks.map(mark => <option key={mark.id} value={mark.id}>{mark.name}</option>)}
          </select>
        </div>
      )}
      {error && <p role="alert" className="text-amber-300">{error}</p>}
      <button type="submit" className="rounded bg-cyan-600 px-2 py-1 text-white">Save fixture unit</button>
    </form>
  );
}
