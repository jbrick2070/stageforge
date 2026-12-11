export type SelectionFilterCategory = 'all' | 'truss' | 'fixtures' | 'platforms' | 'walls';

export interface SelectionFilterOption {
  readonly id: SelectionFilterCategory;
  readonly label: string;
}

export const SELECTION_FILTER_OPTIONS: readonly SelectionFilterOption[] = [
  { id: 'all', label: 'All' },
  { id: 'truss', label: 'Truss' },
  { id: 'fixtures', label: 'Fixtures' },
  { id: 'platforms', label: 'Platforms' },
  { id: 'walls', label: 'LED Walls' },
];

const CATEGORY_PREFIXES: Record<Exclude<SelectionFilterCategory, 'all'>, readonly string[]> = {
  truss: ['truss:', 'span:'],
  fixtures: ['fixture:'],
  platforms: ['deck:'],
  walls: ['wall:'],
};

/**
 * Check whether an organization key (e.g. `fixture:...`, `truss:...`, `span:...`, `deck:...`,
 * `wall:...`, `hang:...`, `prop:...`, `scenery:...`, `model:...`) is pickable under `filter`.
 * Categories outside the four named buckets (hangs, props, scenery, models) are pickable only under `all`.
 */
export function matchesSelectionFilter(
  filter: SelectionFilterCategory,
  organizationKey: string,
): boolean {
  if (filter === 'all') return true;
  const prefixes = CATEGORY_PREFIXES[filter];
  return prefixes.some(prefix => organizationKey.startsWith(prefix));
}

export type DesignerSelectableKind = 'platform' | 'truss' | 'fixture' | 'wall' | 'hang' | 'span' | 'prop' | 'model';

/** Match a 2D Stage Designer SVG item kind against the active selection filter. */
export function matchesDesignerKind(
  filter: SelectionFilterCategory,
  kind: DesignerSelectableKind,
): boolean {
  if (filter === 'all') return true;
  if (filter === 'truss') return kind === 'truss' || kind === 'span';
  if (filter === 'fixtures') return kind === 'fixture';
  if (filter === 'platforms') return kind === 'platform';
  if (filter === 'walls') return kind === 'wall';
  return false;
}
