export const STAGE_PICTURE_PREFIX = 'stageforge.easystagepics.v1.';
export const STAGE_PICTURE_MAX_CHARS = 40_000;

export function isValidStagePicture(value: unknown): value is string {
  return (
    typeof value === 'string'
    && value.length <= STAGE_PICTURE_MAX_CHARS
    && (value.startsWith('data:image/webp;base64,') || value.startsWith('data:image/jpeg;base64,'))
  );
}

export async function makeStagePicture(base64: string): Promise<string | null> {
  if (!base64 || typeof base64 !== 'string' || typeof document === 'undefined' || typeof Image === 'undefined') {
    return null;
  }
  const img = await new Promise<HTMLImageElement | null>((resolve) => {
    const el = new Image();
    el.onload = () => resolve(el.naturalWidth > 0 && el.naturalHeight > 0 ? el : null);
    el.onerror = () => resolve(null);
    el.src = `data:image/jpeg;base64,${base64}`;
  });
  if (!img) return null;
  const tw = 256;
  const th = 144;
  const canvas = document.createElement('canvas');
  canvas.width = tw;
  canvas.height = th;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const targetAspect = tw / th;
  const srcAspect = img.naturalWidth / img.naturalHeight;
  let sx = 0;
  let sy = 0;
  let sw = img.naturalWidth;
  let sh = img.naturalHeight;
  if (srcAspect > targetAspect) {
    sw = img.naturalHeight * targetAspect;
    sx = (img.naturalWidth - sw) / 2;
  } else {
    sh = img.naturalWidth / targetAspect;
    sy = (img.naturalHeight - sh) / 2;
  }
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, tw, th);
  let out = '';
  try {
    out = canvas.toDataURL('image/webp', 0.7);
    if (!out.startsWith('data:image/webp;base64,')) {
      out = canvas.toDataURL('image/jpeg', 0.7);
    }
  } catch {
    return null;
  }
  return isValidStagePicture(out) ? out : null;
}

export function saveStagePicture(storage: Storage | null | undefined, id: string, dataUrl: string): boolean {
  if (!storage || !id.trim() || !isValidStagePicture(dataUrl)) return false;
  try {
    storage.setItem(STAGE_PICTURE_PREFIX + id, dataUrl);
    return true;
  } catch {
    return false;
  }
}

export function readStagePicture(storage: Storage | null | undefined, id: string): string | null {
  if (!storage || !id.trim()) return null;
  try {
    const raw = storage.getItem(STAGE_PICTURE_PREFIX + id);
    return isValidStagePicture(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function removeStagePicture(storage: Storage | null | undefined, id: string): void {
  if (!storage || !id.trim()) return;
  try {
    storage.removeItem(STAGE_PICTURE_PREFIX + id);
  } catch { /* ignore storage errors */ }
}

export function cleanStagePictures(storage: Storage | null | undefined, ids: readonly string[]): number {
  if (!storage) return 0;
  try {
    const keep = new Set(ids);
    const stale: string[] = [];
    for (let i = 0; i < storage.length; i++) {
      const k = storage.key(i);
      if (k && k.startsWith(STAGE_PICTURE_PREFIX) && !keep.has(k.slice(STAGE_PICTURE_PREFIX.length))) {
        stale.push(k);
      }
    }
    for (const k of stale) {
      storage.removeItem(k);
    }
    return stale.length;
  } catch {
    return 0;
  }
}
