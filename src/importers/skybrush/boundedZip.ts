import { inflateSync } from 'fflate';
import { DroneImportError, throwIfAborted } from '../droneImportCommon';
import { crc32 } from './skybrushSpec';

/**
 * Wave F4 bounded ZIP reader for drone imports (lazy importer chunk). The end-of-central-directory record and EVERY
 * central-directory entry are parsed and validated BEFORE a single byte is inflated:
 *  - archive `<= 64 MiB`, `<= 4,096` entries, each entry `<= 16 MiB` declared, `<= 128 MiB` declared in total;
 *  - names: no `..` segment, no absolute / drive paths, no backslash, no NUL, no duplicates;
 *  - only stored (0) or deflate (8), no encryption, no ZIP64, no multi-disk archives;
 *  - `L6`: physically impossible deflate ratios are rejected up front (DEFLATE expands at most ~1032:1, so
 *    `uncompressedSize > compressedSize × 1032` — or a non-empty entry with 0 compressed bytes — is a lie).
 * The importers open archives with `openBoundedZipAsync`, which inflates every entry STREAMED (16 KiB input chunks)
 * and aborts the moment the inflated bytes pass the entry's declared size or the 128 MiB archive total, so a ZIP bomb
 * stops within milliseconds instead of burning CPU. The synchronous `read()` fallback (entries not preloaded, or no
 * native `deflate-raw` stream) is bounded by the ratio guard above and an exact-size output buffer. Every entry's
 * actual size and CRC-32 are checked.
 */

export const ZIP_MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
export const ZIP_MAX_ENTRIES = 4096;
export const ZIP_MAX_ENTRY_BYTES = 16 * 1024 * 1024;
export const ZIP_MAX_TOTAL_BYTES = 128 * 1024 * 1024;
/** Largest expansion DEFLATE can physically produce (258-byte matches from ~2-bit codes). */
export const ZIP_MAX_DEFLATE_RATIO = 1032;
const INFLATE_CHUNK_BYTES = 16 * 1024;

export interface ZipEntryInfo {
  name: string;
  method: 0 | 8;
  compressedSize: number;
  size: number;
  crc: number;
  localOffset: number;
}

export interface BoundedZipPreloadOptions {
  readonly signal?: AbortSignal;
  readonly yieldTurn?: (() => Promise<void>) | false;
}

export interface BoundedZip {
  readonly entries: readonly ZipEntryInfo[];
  has(name: string): boolean;
  /** Inflate one entry (cached; actual size and CRC checked; the running actual total stays `<= 128 MiB`). */
  read(name: string): Uint8Array;
  /** Inflate every file entry through the streamed, early-aborting path (`L6`); `read` then serves the cache. */
  preload(options?: BoundedZipPreloadOptions): Promise<void>;
}

const fail = (message: string): never => {
  throw new DroneImportError(message, 'zip');
};

/** `true` when bytes start with a ZIP local-file or end-of-central-directory signature. */
export function looksLikeZip(bytes: Uint8Array): boolean {
  return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5) && (bytes[3] === 4 || bytes[3] === 6);
}

/** Portable, non-escaping archive path (`a/b.json`), or the reason it is rejected. */
export function zipNameProblem(name: string): string | null {
  if (!name) return 'is empty';
  if (name.includes('\0')) return 'contains NUL';
  if (name.includes('\\')) return 'contains a backslash';
  if (name.startsWith('/') || /^[A-Za-z]:/.test(name)) return 'is absolute';
  if (name.split('/').some((seg) => seg === '..')) return 'escapes the archive (..)';
  return null;
}

/** Lowest-common-denominator stream types (`DecompressionStream` is optional: absent → bounded sync inflate). */
interface StreamLike {
  writable: { getWriter(): { write(chunk: Uint8Array): Promise<void>; close(): Promise<void> } };
  readable: { getReader(): { read(): Promise<{ done: boolean; value?: Uint8Array }>; cancel(): Promise<void> } };
}
type StreamCtor = new (format: 'deflate-raw') => StreamLike;

/**
 * `L6` streamed inflate (native `DecompressionStream('deflate-raw')`, 16 KiB input chunks) that cancels the moment the
 * output passes the entry's declared size or the archive total. Native streaming keeps the startup closures at 0 B
 * (fflate's streaming class would land in the fflate chunk the editor already loads at startup). `null` when the
 * platform has no `deflate-raw` stream (the caller then uses the ratio-guarded synchronous inflate).
 */
async function inflateStreamed(raw: Uint8Array, e: ZipEntryInfo, totalSoFar: number): Promise<Uint8Array | null> {
  const Ctor = (globalThis as { DecompressionStream?: StreamCtor }).DecompressionStream;
  if (!Ctor) return null;
  let stream: StreamLike;
  try {
    stream = new Ctor('deflate-raw');
  } catch {
    return null;
  }
  const writer = stream.writable.getWriter();
  const reader = stream.readable.getReader();
  const feeding = (async () => {
    for (let p = 0; p < raw.length; p += INFLATE_CHUNK_BYTES) await writer.write(raw.slice(p, Math.min(raw.length, p + INFLATE_CHUNK_BYTES)));
    await writer.close();
  })();
  feeding.catch(() => undefined);
  const parts: Uint8Array[] = [];
  let got = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value?.length) continue;
      got += value.length;
      if (got > e.size || totalSoFar + got > ZIP_MAX_TOTAL_BYTES) {
        void reader.cancel().catch(() => undefined);
        if (got > e.size) fail(`ZIP entry "${e.name.slice(0, 80)}" inflates past its declared ${e.size} bytes.`);
        fail(`ZIP archive inflates to more than ${ZIP_MAX_TOTAL_BYTES} bytes.`);
      }
      parts.push(value);
    }
    await feeding;
  } catch (error) {
    if (error instanceof DroneImportError) throw error;
    return fail(`ZIP entry "${e.name.slice(0, 80)}" is not valid deflate data.`);
  }
  const out = new Uint8Array(got);
  let o = 0;
  for (const part of parts) {
    out.set(part, o);
    o += part.length;
  }
  return out;
}

/** Open a bounded ZIP and inflate EVERY file entry up front through the streamed, early-aborting path (`L6`/`R7-M8`). */
export async function openBoundedZipAsync(bytes: Uint8Array, options?: BoundedZipPreloadOptions): Promise<BoundedZip> {
  const zip = openBoundedZip(bytes);
  await zip.preload(options);
  return zip;
}

export function openBoundedZip(bytes: Uint8Array): BoundedZip {
  if (bytes.length > ZIP_MAX_ARCHIVE_BYTES) fail(`ZIP archive is ${bytes.length} bytes (limit ${ZIP_MAX_ARCHIVE_BYTES}).`);
  if (bytes.length < 22) fail('ZIP archive is truncated.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) fail('ZIP end-of-central-directory record not found.');
  const disk = view.getUint16(eocd + 4, true);
  const cdDisk = view.getUint16(eocd + 6, true);
  const onDisk = view.getUint16(eocd + 8, true);
  const count = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (disk !== 0 || cdDisk !== 0 || onDisk !== count) fail('Multi-disk ZIP archives are not supported.');
  if (count === 0xffff || cdOffset === 0xffffffff || cdSize === 0xffffffff) fail('ZIP64 archives are not supported.');
  if (count > ZIP_MAX_ENTRIES) fail(`ZIP archive has ${count} entries (limit ${ZIP_MAX_ENTRIES}).`);
  if (cdOffset + cdSize > eocd) fail('ZIP central directory lies outside the archive.');
  const entries: ZipEntryInfo[] = [];
  const names = new Set<string>();
  let declaredTotal = 0;
  let p = cdOffset;
  const decoder = new TextDecoder('utf-8', { fatal: false });
  for (let i = 0; i < count; i++) {
    if (p + 46 > cdOffset + cdSize || view.getUint32(p, true) !== 0x02014b50) fail('ZIP central directory entry is corrupt.');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const crc = view.getUint32(p + 16, true);
    const compressedSize = view.getUint32(p + 20, true);
    const size = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const localOffset = view.getUint32(p + 42, true);
    if (p + 46 + nameLen + extraLen + commentLen > cdOffset + cdSize) fail('ZIP central directory entry runs past the directory.');
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + extraLen + commentLen;
    const problem = zipNameProblem(name);
    if (problem) fail(`ZIP entry "${name.replace(/\0/g, '\\0').slice(0, 80)}" ${problem}.`);
    if (names.has(name)) fail(`ZIP entry "${name.slice(0, 80)}" is duplicated.`);
    names.add(name);
    if (flags & 1) fail(`ZIP entry "${name.slice(0, 80)}" is encrypted.`);
    if (compressedSize === 0xffffffff || size === 0xffffffff || localOffset === 0xffffffff) fail('ZIP64 archives are not supported.');
    if (name.endsWith('/')) continue;
    if (method !== 0 && method !== 8) fail(`ZIP entry "${name.slice(0, 80)}" uses unsupported compression method ${method}.`);
    if (size > ZIP_MAX_ENTRY_BYTES) fail(`ZIP entry "${name.slice(0, 80)}" declares ${size} bytes (limit ${ZIP_MAX_ENTRY_BYTES}).`);
    if (method === 0 && compressedSize !== size) fail(`Stored ZIP entry "${name.slice(0, 80)}" has inconsistent sizes.`);
    if (method === 8 && size > 0 && (compressedSize === 0 || size > compressedSize * ZIP_MAX_DEFLATE_RATIO)) {
      fail(`ZIP entry "${name.slice(0, 80)}" claims an impossible compression ratio (${size} from ${compressedSize} bytes).`);
    }
    declaredTotal += size;
    if (declaredTotal > ZIP_MAX_TOTAL_BYTES) fail(`ZIP archive declares more than ${ZIP_MAX_TOTAL_BYTES} bytes in total.`);
    if (localOffset + 30 > cdOffset) fail(`ZIP entry "${name.slice(0, 80)}" has an invalid local header offset.`);
    entries.push({ name, method: method as 0 | 8, compressedSize, size, crc, localOffset });
  }
  const byName = new Map(entries.map((e) => [e.name, e]));
  const cache = new Map<string, Uint8Array>();
  let actualTotal = 0;
  const rawOf = (e: ZipEntryInfo): Uint8Array => {
    const o = e.localOffset;
    if (view.getUint32(o, true) !== 0x04034b50) fail(`ZIP entry "${e.name.slice(0, 80)}" has a corrupt local header.`);
    const start = o + 30 + view.getUint16(o + 26, true) + view.getUint16(o + 28, true);
    const end = start + e.compressedSize;
    if (end > bytes.length) fail(`ZIP entry "${e.name.slice(0, 80)}" runs past the archive.`);
    return bytes.subarray(start, end);
  };
  const accept = (e: ZipEntryInfo, data: Uint8Array): Uint8Array => {
    if (data.length !== e.size) fail(`ZIP entry "${e.name.slice(0, 80)}" inflates to a different size than declared.`);
    actualTotal += data.length;
    if (actualTotal > ZIP_MAX_TOTAL_BYTES) fail(`ZIP archive inflates to more than ${ZIP_MAX_TOTAL_BYTES} bytes.`);
    if (crc32(data) !== e.crc) fail(`ZIP entry "${e.name.slice(0, 80)}" fails its CRC-32 check.`);
    cache.set(e.name, data);
    return data;
  };
  const inflateSyncBounded = (raw: Uint8Array, e: ZipEntryInfo): Uint8Array => {
    // One byte of headroom: an entry inflating past its declared size fills it and is rejected by `accept`.
    try {
      return inflateSync(raw, { out: new Uint8Array(e.size + 1) });
    } catch {
      return fail(`ZIP entry "${e.name.slice(0, 80)}" is not valid deflate data.`);
    }
  };
  return {
    entries,
    has: (name) => byName.has(name),
    read(name: string): Uint8Array {
      const hit = cache.get(name);
      if (hit) return hit;
      const e = byName.get(name) ?? fail(`ZIP entry "${name.slice(0, 80)}" does not exist.`);
      const raw = rawOf(e);
      return accept(e, e.method === 0 ? raw : inflateSyncBounded(raw, e));
    },
    async preload(options?: BoundedZipPreloadOptions): Promise<void> {
      for (let i = 0; i < entries.length; i++) {
        if (options?.yieldTurn && (i & 15) === 0) await options.yieldTurn();
        throwIfAborted(options?.signal);
        const e = entries[i];
        if (cache.has(e.name)) continue;
        const raw = rawOf(e);
        if (e.method === 0) accept(e, raw);
        else accept(e, (await inflateStreamed(raw, e, actualTotal)) ?? inflateSyncBounded(raw, e));
      }
    },
  };
}
