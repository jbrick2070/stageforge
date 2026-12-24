import { useId, useMemo } from 'react';
import { stageOverlayFieldKeys, type StageOverlayMode } from '../data/stageOverlay';
import type { StageOrganization } from '../data/stageOrganization';

export interface StageOverlayControlProps {
  mode: StageOverlayMode;
  onMode: (mode: StageOverlayMode) => void;
}

export function StageOverlayControls({ organization, mode, onMode, legend }: StageOverlayControlProps & {
  organization?: StageOrganization;
  legend?: readonly { label: string; color: string }[];
}) {
  const selectId = useId();
  const fields = useMemo(() => organization ? stageOverlayFieldKeys(organization) : [], [organization]);
  const missingField = mode.startsWith('field:') && !fields.includes(mode.slice(6));
  return (
    <div className="space-y-1 pb-2">
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={selectId}>Colour overlay</label>
        <select id={selectId} className="max-w-full rounded border border-zinc-600 bg-zinc-900 px-1"
          value={mode} onChange={event => onMode(event.target.value as StageOverlayMode)}>
          <option value="off">Off</option>
          <option value="layer" disabled={!organization}>Layer</option>
          <option value="class" disabled={!organization}>Class</option>
          <optgroup label="Fixture properties">
            <option value="model">Model</option>
            <option value="universe">DMX universe</option>
            <option value="patch">Patch status</option>
            <option value="phase">Power phase</option>
            <option value="weight">Weight</option>
          </optgroup>
          {fields.length > 0 && <optgroup label="Custom fields">
            {fields.map(key => <option key={key} value={`field:${key}`}>{key}</option>)}
          </optgroup>}
          {missingField && <option value={mode} disabled>{mode.slice(6)} (unavailable)</option>}
        </select>
      </div>
      {mode === 'class' && <p>Uses each object’s first assigned class.</p>}
      {mode === 'weight' && <p>Uses verified catalogue weights per fixture.</p>}
      {legend && <ul aria-label="Colour overlay legend" className="space-y-1">
        {legend.map(({ label, color }) => <li key={label} className="flex items-baseline gap-2 break-all">
          <span aria-hidden="true" className="inline-block h-2.5 w-2.5 shrink-0 rounded-sm" style={{ backgroundColor: color }} />
          {label}
        </li>)}
      </ul>}
    </div>
  );
}
