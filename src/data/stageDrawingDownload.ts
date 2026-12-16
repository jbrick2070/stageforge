import { organizationView, type LayerView } from './stageOrganization';
import { loadFixtureLabelToken } from './fixtureLabel';
import type { NativeStage, ShowInterchange } from './showFile';
import type { RigConfig } from '../types/show';

export async function stageDrawingDownload(
  action: 'dxf' | 'svg' | 'fieldsCsv' | 'mvr', rig: RigConfig, stage: NativeStage | undefined,
  view?: LayerView, interchange?: ShowInterchange, resources?: ReadonlyMap<string, Uint8Array>,
) {
  const scope = view && { hidden: organizationView(stage?.organization, view).hidden };
  if (action === 'mvr') {
    const [{ exportMvrDocument }, { version }] = await Promise.all([import('../interchange/mvr/exportMvr'), import('../../package.json')]);
    const { bytes, notes } = exportMvrDocument(rig, stage, version, interchange, resources, scope);
    return { extension: 'mvr', blob: new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'application/octet-stream' }), notes };
  }
  if (action === 'dxf') {
    const { exportStageDxf } = await import('./stageDxf');
    return { extension: 'dxf', blob: new Blob([exportStageDxf(rig, stage, scope)], { type: 'application/dxf' }) };
  }
  const { exportStageSvg, exportStageFieldsCsv } = await import('./stageDrawing');
  if (action === 'svg') {
    const svg = exportStageSvg(rig, stage, scope, loadFixtureLabelToken());
    return { extension: 'svg', blob: new Blob([svg], { type: 'image/svg+xml' }) };
  }
  return { extension: 'fields.csv', blob: new Blob([exportStageFieldsCsv(rig, stage, scope)], { type: 'text/csv;charset=utf-8' }) };
}
