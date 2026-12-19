export const GUIDED_SHOW_KEY = 'stageforge.guidedShow.v1';

export function shouldShowGuidedShow(
  search: string,
  opts: { webdriver: boolean; viewer: boolean; stored: string | null },
): boolean {
  if (opts.viewer) return false;
  const params = new URLSearchParams(search);
  if (params.get('coach') === '1') return true;
  if (params.has('probe') || opts.webdriver || opts.stored === '1') return false;
  return true;
}

export function markGuidedShowDone(storage: Pick<Storage, 'setItem'> | null): void {
  try {
    storage?.setItem(GUIDED_SHOW_KEY, '1');
  } catch {
    // Ignore storage errors in private browsing.
  }
}
