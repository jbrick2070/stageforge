import type { ReactNode } from 'react';
import type { LayerView, LayerViewAction, StageOrganization } from '../data/stageOrganization';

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

export function LayerViewportMenu({ children, ...props }: Parameters<typeof LayerViewControls>[0] & { children?: ReactNode }) {
  if (!props.organization) return null;
  return (
    <details className="relative max-[700px]:static">
      <summary className="transport-btn cursor-pointer list-none">Layers</summary>
      <div className="audio-popover right-0 left-auto max-h-[60vh] w-64 overflow-auto p-2 max-[700px]:right-2">
        {children}
        <LayerViewControls {...props} flat />
      </div>
    </details>
  );
}
