/** Settings a tester can add to the address for one visit. Nothing here is saved. */
export interface XrLinkSettings {
  /** `?vrscale=`: a picture of this size that never changes, 0.5 to 1. */
  readonly pictureScale?: number;
  /** `?vrhz=`: pictures a second to ask the headset for. */
  readonly frameRate?: number;
  /** `?vrlook=light` or `?vrlook=full`. */
  readonly renderTier?: 'high' | 'low';
  /** Short text for the report, empty when no setting was used. */
  readonly label: string;
}

export function parseXrLinkSettings(search: string): XrLinkSettings {
  const params = new URLSearchParams(search);
  const read = (name: string) => params.get(name)?.trim().toLowerCase() ?? '';
  const size = /^[01]?(\.\d+)?$/.test(read('vrscale')) ? Number(read('vrscale')) : 0;
  const look = read('vrlook');
  const pictureScale = size >= 0.5 && size <= 1 ? size : undefined;
  const frameRate = ['72', '80', '90', '120'].includes(read('vrhz')) ? Number(read('vrhz')) : undefined;
  const renderTier = look === 'light' ? 'low' : look === 'full' ? 'high' : undefined;
  return {
    pictureScale, frameRate, renderTier,
    label: [
      pictureScale && `vrscale ${pictureScale}`, frameRate && `vrhz ${frameRate}`, renderTier && `vrlook ${look}`,
    ].filter(Boolean).join(', '),
  };
}

/** Asks the headset for a frame rate if this browser can. A refusal is fine: the report shows what really runs. */
export function requestXrFrameRate(session: XRSession, frameRate: number): void {
  if (!session.supportedFrameRates?.includes(frameRate)) return;
  try {
    void session.updateTargetFrameRate?.(frameRate).catch(() => {});
  } catch { /* synchronous refusal (e.g. ended session) must not abort VR entry */ }
}
