export const PUBLIC_XR_SHOW_URL = 'https://jbrick2070.github.io/stageforge/xr-show.html';
export const QUEST_OPEN_URL = 'https://www.oculus.com/open_url/?url=';

export type PageAddress = { protocol: string; hostname: string; origin: string; pathname: string };

export function isLocalHost(rawHost: string): boolean {
  const host = rawHost.toLowerCase().replace(/\.$/, '');
  // A bare IPv6 address or a one-word name is never a public show page.
  if (host.startsWith('[') || !host.includes('.')) return true;
  if (/\.(localhost|local|test|lan|internal|home\.arpa|ts\.net)$/.test(host)) return true;
  const ip = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (!ip) return false;
  const a = Number(ip[1]);
  const b = Number(ip[2]);
  return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127);
}

/** The page's own address when a headset could reach it, else the public one. Never carries a query. */
export function questBaseUrl(location: PageAddress): string {
  if (location.protocol !== 'https:' || isLocalHost(location.hostname)) return PUBLIC_XR_SHOW_URL;
  return location.origin + location.pathname;
}

/** True when the QR code (which always points to the public address) leads where this page does. */
export function questQrMatchesPage(location: PageAddress): boolean {
  return questBaseUrl(location) === PUBLIC_XR_SHOW_URL;
}

/** Address of the show to open on the headset. Keeps only what picks the show. */
export function questShowUrl(location: PageAddress, showId: string, actIndex: number): string {
  const base = questBaseUrl(location);
  if (showId !== 'detroit-concert') return `${base}?show=signal-tower`;
  const act = Math.min(7, Math.max(1, Math.trunc(Number.isFinite(actIndex) ? actIndex : 0) + 1));
  return `${base}?concert=detroit&act=${act}`;
}

/** Address of a shared Easy Build stage on the headset page. Keeps only `?build=`. */
export function questBuildUrl(location: PageAddress, encoded: string): string {
  const base =
    location.protocol === 'https:' && !isLocalHost(location.hostname)
      ? new URL('xr-show.html', location.origin + location.pathname).href
      : PUBLIC_XR_SHOW_URL;
  return `${base}?build=${encoded}`;
}

export function questOpenLink(showUrl: string): string {
  return QUEST_OPEN_URL + encodeURIComponent(showUrl);
}
