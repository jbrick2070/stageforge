import type { StillCaptureHost } from '../capture/stillCapture';

export const POSTER_WIDTH = 1080;
export const POSTER_HEIGHT = 1620;
export const POSTER_IMAGE_HEIGHT = 608;
export const POSTER_MAX_QR_LINK = 900;
export const POSTER_MARGIN_X = 72;
export const POSTER_TITLE_MAX_WIDTH = POSTER_WIDTH - POSTER_MARGIN_X * 2; // 936
export const POSTER_TITLE_MAX_SIZE = 132;
export const POSTER_TITLE_MIN_SIZE = 72;
export const POSTER_TITLE_STEP = 4;

export function shouldIncludePosterQr(link: string): boolean {
  return link.length > 0 && link.length <= POSTER_MAX_QR_LINK;
}

export function posterRoomSubtitle(room: string): string {
  const clean = room.trim();
  const titled = clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : 'Stage';
  return `${titled} stage · StageForge`;
}

function truncateToWidth(
  text: string,
  fontSize: number,
  maxWidth: number,
  measure: (text: string, fontSize: number) => number,
): string {
  const ellipsis = '…';
  if (measure(text, fontSize) <= maxWidth) return text;
  let end = text.length;
  while (end > 0) {
    const candidate = `${text.slice(0, end).trimEnd()}${ellipsis}`;
    if (measure(candidate, fontSize) <= maxWidth) return candidate;
    end--;
  }
  return ellipsis;
}

export function fitPosterTitle(
  rawTitle: string,
  measure: (text: string, fontSize: number) => number,
): { readonly fontSize: number; readonly lines: readonly string[] } {
  const title = rawTitle.trim().replace(/\s+/g, ' ') || 'My stage';

  for (let size = POSTER_TITLE_MAX_SIZE; size >= POSTER_TITLE_MIN_SIZE; size -= POSTER_TITLE_STEP) {
    if (measure(title, size) <= POSTER_TITLE_MAX_WIDTH) {
      return { fontSize: size, lines: [title] };
    }
  }

  const size = POSTER_TITLE_MIN_SIZE;
  const words = title.split(' ');
  if (words.length >= 2) {
    let bestSplit = 1;
    let bestDiff = Number.POSITIVE_INFINITY;
    let foundFittingFirst = false;
    for (let i = 1; i < words.length; i++) {
      const first = words.slice(0, i).join(' ');
      if (measure(first, size) > POSTER_TITLE_MAX_WIDTH) break;
      foundFittingFirst = true;
      const second = words.slice(i).join(' ');
      const diff = Math.abs(measure(first, size) - measure(second, size));
      if (diff <= bestDiff) {
        bestDiff = diff;
        bestSplit = i;
      }
    }
    if (foundFittingFirst) {
      const line1 = words.slice(0, bestSplit).join(' ');
      const line2 = truncateToWidth(words.slice(bestSplit).join(' '), size, POSTER_TITLE_MAX_WIDTH, measure);
      return { fontSize: size, lines: [line1, line2] };
    }
  }

  // Fallback for a single unbroken token wider than POSTER_TITLE_MAX_WIDTH at 72px.
  let split = Math.max(1, title.length - 1);
  while (split > 1 && measure(title.slice(0, split), size) > POSTER_TITLE_MAX_WIDTH) {
    split--;
  }
  const line1 = title.slice(0, split);
  const line2 = truncateToWidth(title.slice(split), size, POSTER_TITLE_MAX_WIDTH, measure);
  return { fontSize: size, lines: [line1, line2] };
}

function defaultWaitFrames(count: number, extraMs: number): Promise<void> {
  return new Promise((resolve) => {
    const step = (remaining: number) => {
      if (remaining <= 0) {
        if (extraMs > 0) {
          setTimeout(resolve, extraMs);
        } else {
          resolve();
        }
        return;
      }
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(() => step(remaining - 1));
      } else {
        setTimeout(() => step(remaining - 1), 16);
      }
    };
    step(count);
  });
}

export async function waitForPosterHostReady(
  host: Pick<StillCaptureHost, 'isViewportInStandby'>,
  waitFn: (frames: number, extraMs: number) => Promise<void> = defaultWaitFrames,
): Promise<boolean> {
  const wasStandby = host.isViewportInStandby();
  for (let i = 0; i < 20 && host.isViewportInStandby(); i++) {
    await waitFn(1, 0);
  }
  await waitFn(2, wasStandby ? 300 : 0);
  return wasStandby;
}

async function decodePngDrawable(blob: Blob): Promise<{
  readonly source: CanvasImageSource;
  readonly width: number;
  readonly height: number;
  readonly cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    const bitmap = await createImageBitmap(blob);
    return {
      source: bitmap,
      width: bitmap.width,
      height: bitmap.height,
      cleanup: () => {
        bitmap.close();
      },
    };
  }
  const url = URL.createObjectURL(blob);
  const img = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Could not decode stage image.'));
      img.src = url;
    });
    return {
      source: img,
      width: img.naturalWidth,
      height: img.naturalHeight,
      cleanup: () => {
        URL.revokeObjectURL(url);
      },
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    throw err;
  }
}

export interface RenderStagePosterInput {
  readonly host: StillCaptureHost;
  readonly title: string;
  readonly room: string;
  readonly link: string;
}

export async function renderStagePoster({
  host,
  title,
  room,
  link,
}: RenderStagePosterInput): Promise<Blob> {
  const blocked = host.getCaptureBlockedReason?.();
  if (blocked) {
    throw new Error(blocked);
  }
  await waitForPosterHostReady(host);

  const { captureStillPng } = await import('../capture/stillCapture');
  const still = await captureStillPng(host, '1080p');

  if (typeof document !== 'undefined' && document.fonts?.load) {
    await Promise.all([
      document.fonts.load('700 132px "Space Grotesk"'),
      document.fonts.load('500 40px Inter'),
    ]).catch(() => {});
  }

  const canvas = document.createElement('canvas');
  canvas.width = POSTER_WIDTH;
  canvas.height = POSTER_HEIGHT;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    canvas.width = 0;
    canvas.height = 0;
    throw new Error('Could not allocate poster canvas.');
  }

  try {
    ctx.fillStyle = '#0b0d12';
    ctx.fillRect(0, 0, POSTER_WIDTH, POSTER_HEIGHT);

    const decoded = await decodePngDrawable(still.blob);
    try {
      ctx.drawImage(decoded.source, 0, 0, POSTER_WIDTH, POSTER_IMAGE_HEIGHT);
    } finally {
      decoded.cleanup();
    }

    const fitted = fitPosterTitle(title, (text, fontSize) => {
      ctx.font = `700 ${fontSize}px "Space Grotesk", sans-serif`;
      return ctx.measureText(text).width;
    });
    ctx.fillStyle = '#ffffff';
    ctx.font = `700 ${fitted.fontSize}px "Space Grotesk", sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    if (fitted.lines.length === 1) {
      ctx.fillText(fitted.lines[0], POSTER_MARGIN_X, 770);
    } else {
      ctx.fillText(fitted.lines[0], POSTER_MARGIN_X, 724);
      ctx.fillText(fitted.lines[1], POSTER_MARGIN_X, 808);
    }

    ctx.fillStyle = '#b9c2d0';
    ctx.font = '500 40px Inter, sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(posterRoomSubtitle(room), POSTER_MARGIN_X, 872);

    if (shouldIncludePosterQr(link)) {
      const { qrPath } = await import('../xr/OpenOnQuest');
      const qr = qrPath(link);
      const px = Math.floor(640 / qr.size);
      const box = px * qr.size;
      const left = Math.round((POSTER_WIDTH - box) / 2);
      const top = 912;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(left, top, box, box);
      ctx.save();
      ctx.translate(left, top);
      ctx.scale(px, px);
      ctx.fillStyle = '#000000';
      ctx.fill(new Path2D(qr.d));
      ctx.restore();

      ctx.fillStyle = '#b9c2d0';
      ctx.font = '500 36px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Scan to open this stage', POSTER_WIDTH / 2, 1596);
    } else {
      ctx.fillStyle = '#b9c2d0';
      ctx.font = '500 40px Inter, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('Ask me for the link', POSTER_WIDTH / 2, 1240);
    }

    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(
        (b) => {
          if (b) resolve(b);
          else reject(new Error('Could not encode poster PNG.'));
        },
        'image/png',
      );
    });
    return blob;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}
