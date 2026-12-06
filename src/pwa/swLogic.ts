export const PWA_CACHE_PREFIX = 'stageforge-pwa-';
export const CONCERT_MEDIA_CACHE_NAME = 'stageforge-concert-media-v1';
export const NETWORK_NAVIGATION_TIMEOUT_MS = 3000;
export const XR_SHELL_PATH = 'xr-show.html';
export const EDITOR_SHELL_PATH = 'index.html';
export const XR_TRACK_PATH = 'demo/track.mp3';
export const DETROIT_AUDIO_PATH_RE = /^demo\/detroit\/\d{2}-[a-z-]+\.mp3$/;

export function isDetroitAudioAssetPath(assetPath: string): boolean {
  return DETROIT_AUDIO_PATH_RE.test(assetPath);
}

export function matchesIfRange(cached: Response, ifRange: string | null): boolean {
  if (!ifRange) return true;
  const trimmed = ifRange.trim();
  if (!trimmed || trimmed.startsWith('W/')) return false;
  const etag = cached.headers.get('etag');
  const lastModified = cached.headers.get('last-modified');
  return (etag !== null && trimmed === etag) || (lastModified !== null && trimmed === lastModified);
}

export function isHtmlNavigation(request: Request): boolean {
  return request.mode === 'navigate' || /text\/html/i.test(request.headers.get('accept') ?? '');
}

/** Source and link references in Vite's emitted HTML. */
export function htmlAssetReferences(html: string): string[] {
  return Array.from(html.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)=["']([^"']+)["']/gi), (match) => match[1]);
}

/** Successful HTTP exchanges are authoritative, including error status pages. */
export async function networkFirstNavigation(
  request: Request,
  fallback: () => Promise<Response | undefined>,
  options: {
    fetch?: typeof fetch;
    timeoutMs?: number;
    onFresh?: (response: Response) => void;
  } = {},
): Promise<Response> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => {
      resolve(undefined);
      controller.abort();
    }, options.timeoutMs ?? NETWORK_NAVIGATION_TIMEOUT_MS);
  });
  let response: Response | undefined;
  try {
    response = await Promise.race([
      (options.fetch ?? fetch)(request, { cache: 'no-store', signal: controller.signal }),
      timeout,
    ]);
  } catch {
    // A transport failure has the same fallback as a timeout.
  } finally {
    clearTimeout(timer);
  }
  if (!response) return await fallback() ?? Response.error();
  if (response.ok) options.onFresh?.(response);
  return response;
}

/** Serve a single byte range from a full cached representation. */
export async function sliceAudioRange(response: Response, range: string): Promise<Response> {
  const data = await response.arrayBuffer();
  const size = data.byteLength;
  const match = /^bytes=(\d*)-(\d*)$/i.exec(range.trim());
  const headers = new Headers(response.headers);
  headers.delete('Content-Encoding');
  headers.set('Accept-Ranges', 'bytes');

  if (size && match && (match[1] || match[2])) {
    const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
    const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
    if (start <= end) {
      headers.set('Content-Range', `bytes ${start}-${end}/${size}`);
      headers.set('Content-Length', String(end - start + 1));
      return new Response(data.slice(start, end + 1), { status: 206, headers });
    }
  }
  headers.set('Content-Range', `bytes */${size}`);
  headers.set('Content-Length', '0');
  return new Response(null, { status: 416, headers });
}

/** Serve a full cached audio 200 or honor single-range + If-Range requests with 206 / 416. */
export async function serveCachedAudioResponse(cached: Response, request: Request): Promise<Response> {
  const range = request.headers.get('range');
  if (!range) return cached;
  const ifRange = request.headers.get('if-range');
  if (!matchesIfRange(cached, ifRange)) return cached;
  return sliceAudioRange(cached, range);
}
