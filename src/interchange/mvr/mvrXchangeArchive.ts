import { MAX_MVR_BYTES } from './mvrXchangeProtocol';

export const MAX_MVR_XCHANGE_ENTRIES = 1024;
const MAX_INFLATED_BYTES = 128 * 1024 * 1024;
const MAX_TEXT_BYTES = 8 * 1024 * 1024;
const UTF8 = 0x0800;
const DESCRIPTOR = 0x0008;
const ALLOWED_FLAGS = UTF8 | DESCRIPTOR | 0x0006;
const invalidZip = () => new Error('Invalid MVR-xchange ZIP directory or local entry header.');

interface RemoteEntry {
  name: string;
  start: number;
  end: number;
  size: number;
  method: number;
  crc: number;
}

/** Inspect every entry before decompressing any of them. All admitted archives fit ZIP32. */
export function validateMvrXchangeArchive(bytes: Uint8Array): Map<string, RemoteEntry> {
  if (bytes.byteLength > MAX_MVR_BYTES) throw new Error('MVR-xchange archive exceeds the file size limit.');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (offset: number) => view.getUint16(offset, true);
  const u32 = (offset: number) => view.getUint32(offset, true);
  let footer = bytes.byteLength - 22;
  const earliestFooter = Math.max(0, footer - 65535);
  while (footer >= earliestFooter && (u32(footer) !== 0x06054b50 || footer + 22 + u16(footer + 20) !== bytes.byteLength)) footer--;
  if (footer < earliestFooter || u16(footer + 4) || u16(footer + 6) || u16(footer + 8) !== u16(footer + 10)) throw invalidZip();
  const count = u16(footer + 10);
  if (count > MAX_MVR_XCHANGE_ENTRIES) throw new Error('MVR-xchange archive has too many entries.');
  const directory = u32(footer + 16);
  if (directory + u32(footer + 12) !== footer) throw invalidZip();

  const entries = new Map<string, RemoteEntry>();
  const ranges: Array<{ start: number; end: number }> = [];
  const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
  let expanded = 0;
  let cursor = directory;
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > footer || u32(cursor) !== 0x02014b50 || u16(cursor + 34)) throw invalidZip();
    const flags = u16(cursor + 8);
    const method = u16(cursor + 10);
    const crc = u32(cursor + 16);
    const compressed = u32(cursor + 20);
    const size = u32(cursor + 24);
    const nameSize = u16(cursor + 28);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameSize;
    const local = u32(cursor + 42);
    cursor = nameEnd + u16(cursor + 30) + u16(cursor + 32);
    if (cursor > footer || nameSize === 0 || nameSize > 255 || (flags & ~ALLOWED_FLAGS) ||
        (method !== 0 && method !== 8) || (method === 0 && size !== compressed)) throw invalidZip();
    const rawName = bytes.subarray(nameStart, nameEnd);
    const name = decoder.decode(rawName);
    if (name === '.' || name === '..' || /[\\/:\x00-\x1f\x7f\ufeff]/u.test(name)) throw invalidZip();
    const key = name.toLowerCase();
    if (entries.has(key)) throw new Error(`Duplicate MVR-xchange archive entry "${name}".`);

    const text = /\.(xml|json|txt)$/i.test(name);
    expanded += size;
    if (size > (text ? MAX_TEXT_BYTES : MAX_MVR_BYTES) || expanded > MAX_INFLATED_BYTES) {
      throw new Error('MVR-xchange archive exceeds its expanded size limit.');
    }
    if (local + 30 > directory || u32(local) !== 0x04034b50 ||
        u16(local + 6) !== flags || u16(local + 8) !== method || u16(local + 26) !== nameSize) throw invalidZip();
    const start = local + 30 + nameSize + u16(local + 28);
    const end = start + compressed;
    if (end > directory || !rawName.every((byte, position) => byte === bytes[local + 30 + position])) throw invalidZip();

    const localValues = [u32(local + 14), u32(local + 18), u32(local + 22)];
    const expected = [crc, compressed, size];
    let entryEnd = end;
    if (flags & DESCRIPTOR) {
      if (localValues.some((value, i) => value !== 0 && value !== expected[i])) throw invalidZip();
      const matchesDescriptor = (offset: number) => offset + 12 <= directory && expected.every((value, i) => value === u32(offset + i * 4));
      if (matchesDescriptor(end)) entryEnd += 12;
      else if (end + 16 <= directory && u32(end) === 0x08074b50 && matchesDescriptor(end + 4)) entryEnd += 16;
      else throw invalidZip();
    } else if (localValues.some((value, i) => value !== expected[i])) throw invalidZip();

    ranges.push({ start: local, end: entryEnd });
    entries.set(key, { name, start, end, size, method, crc });
  }
  if (cursor !== footer || !entries.has('generalscenedescription.xml')) throw invalidZip();
  ranges.sort((a, b) => a.start - b.start);
  let offset = 0;
  for (const range of ranges) {
    if (offset !== range.start) throw invalidZip();
    offset = range.end;
  }
  if (offset !== directory) throw invalidZip();
  return entries;
}
