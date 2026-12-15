export interface StageExportScope {
  hidden: ReadonlySet<string>;
}

export function stageExportScopeLabel(scope?: StageExportScope): string {
  return scope ? 'Export scope: Visible only' : 'Export scope: Full show';
}
