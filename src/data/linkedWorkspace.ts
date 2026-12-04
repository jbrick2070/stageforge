export const LINKED_SPLIT_MIN_WIDTH = 960;

export type LinkedPane = 'stage' | 'plan';

export function linkedWorkspaceLayout(width: number, linked: boolean, narrowPane: LinkedPane): LinkedPane | 'split' {
  if (!linked) return 'stage';
  return width >= LINKED_SPLIT_MIN_WIDTH ? 'split' : narrowPane;
}
