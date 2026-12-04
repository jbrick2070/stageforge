// PosiStageNet v2.03, https://github.com/vyv/psn-cpp/tree/master/doc
export const PSN_DATA_PACKET = 0x6755;
export const PSN_INFO_PACKET = 0x6756;
export const PSN_MAX_PACKET_BYTES = 1500;

const CHUNK_BYTES = 4;
const CHILDREN = 0x8000;
const LENGTH_MASK = 0x7fff;
const MAX_CHUNK_DEPTH = 8;
const HEADER_BYTES = 12;
const MAX_UINT64 = (1n << 64n) - 1n;

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const encoder = new TextEncoder();

export interface PsnVector3 { x: number; y: number; z: number }

interface PsnHeader {
  timestampUs: bigint;
  versionHigh: 2;
  versionLow: number;
  frameId: number;
  framePacketCount: number;
}

export interface PsnInfoTracker { id: number; name?: string }

export interface PsnDataTracker {
  id: number;
  position?: PsnVector3;
  speed?: PsnVector3;
  orientation?: PsnVector3;
  validity?: number;
  acceleration?: PsnVector3;
  targetPosition?: PsnVector3;
  timestampUs?: bigint;
}

export interface PsnInfoPacket extends PsnHeader {
  kind: 'info';
  systemName?: string;
  trackers: PsnInfoTracker[];
}

export interface PsnDataPacket extends PsnHeader {
  kind: 'data';
  trackers: PsnDataTracker[];
}

export type PsnPacket = PsnInfoPacket | PsnDataPacket;

// The byte cap also bounds the total number of chunks (each consumes at least four bytes).
// Validate every ancestor boundary before allocating fields or reading string bytes.
function checkChildren(view: DataView, start: number, end: number, depth: number): boolean {
  if (depth > MAX_CHUNK_DEPTH) return false;
  while (start < end) {
    if (end - start < CHUNK_BYTES) return false;
    const field = view.getUint16(start + 2, true);
    const body = start + CHUNK_BYTES;
    const next = body + (field & LENGTH_MASK);
    if (next > end || ((field & CHILDREN) && !checkChildren(view, body, next, depth + 1))) return false;
    start = next;
  }
  return true;
}

function* chunks(view: DataView, start: number, end: number) {
  while (start < end) {
    const id = view.getUint16(start, true);
    const field = view.getUint16(start + 2, true);
    const body = start + CHUNK_BYTES;
    const length = field & LENGTH_MASK;
    start = body + length;
    yield { id, body, length, end: start, children: Boolean(field & CHILDREN) };
  }
}

function vector(view: DataView, at: number): PsnVector3 | null {
  const x = view.getFloat32(at, true);
  const y = view.getFloat32(at + 4, true);
  const z = view.getFloat32(at + 8, true);
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(z) ? { x, y, z } : null;
}

const vectorFields = ['position', 'speed', 'orientation', null, 'acceleration', 'targetPosition'] as const;

function readDataTracker(view: DataView, id: number, start: number, end: number): PsnDataTracker | null {
  const tracker: PsnDataTracker = { id };
  let seen = 0;
  for (const chunk of chunks(view, start, end)) {
    if (chunk.id > 6) continue;
    const bit = 1 << chunk.id;
    if (chunk.children || (seen & bit)) return null;
    seen |= bit;
    if (chunk.id === 3) {
      if (chunk.length !== 4) return null;
      const validity = view.getFloat32(chunk.body, true);
      if (!Number.isFinite(validity) || validity < 0 || validity > 1) return null;
      tracker.validity = validity;
    } else if (chunk.id === 6) {
      if (chunk.length !== 8) return null;
      tracker.timestampUs = view.getBigUint64(chunk.body, true);
    } else {
      if (chunk.length !== 12) return null;
      const field = vectorFields[chunk.id];
      const value = vector(view, chunk.body);
      if (!field || !value) return null;
      tracker[field] = value;
    }
  }
  return tracker;
}

function readInfoTracker(view: DataView, bytes: Uint8Array, id: number, start: number, end: number): PsnInfoTracker | null {
  const tracker: PsnInfoTracker = { id };
  for (const chunk of chunks(view, start, end)) {
    if (chunk.id !== 0) continue;
    if (chunk.children || tracker.name !== undefined) return null;
    tracker.name = decoder.decode(bytes.subarray(chunk.body, chunk.end));
  }
  return tracker;
}

/** Decode one UDP datagram. Invalid framing, fields or names reject the entire datagram. */
export function decodePsnPacket(bytes: Uint8Array): PsnPacket | null {
  if (!ArrayBuffer.isView(bytes) || !(bytes instanceof Uint8Array) || bytes.byteLength < CHUNK_BYTES + CHUNK_BYTES + HEADER_BYTES ||
      bytes.byteLength > PSN_MAX_PACKET_BYTES) return null;

  try {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const id = view.getUint16(0, true);
    const info = id === PSN_INFO_PACKET;
    if (!info && id !== PSN_DATA_PACKET) return null;
    if (view.getUint16(2, true) !== (CHILDREN | (view.byteLength - CHUNK_BYTES)) ||
        !checkChildren(view, CHUNK_BYTES, view.byteLength, 1)) return null;

    let header: PsnHeader | undefined;
    for (const chunk of chunks(view, CHUNK_BYTES, view.byteLength)) {
      if (chunk.id !== 0) continue;
      // The reference encoder writes sizeof(packet_header), which can include ABI padding.
      if (header || chunk.children || chunk.length < HEADER_BYTES) return null;
      const versionHigh = view.getUint8(chunk.body + 8);
      const versionLow = view.getUint8(chunk.body + 9);
      const framePacketCount = view.getUint8(chunk.body + 11);
      if (versionHigh !== 2 || versionLow > 3 || framePacketCount === 0) return null;
      header = { timestampUs: view.getBigUint64(chunk.body, true), versionHigh, versionLow,
        frameId: view.getUint8(chunk.body + 10), framePacketCount };
    }
    if (!header) return null;

    const packet: PsnPacket = info ? { ...header, kind: 'info', trackers: [] } : { ...header, kind: 'data', trackers: [] };
    const listId = info ? 2 : 1;
    let hasList = false;
    for (const chunk of chunks(view, CHUNK_BYTES, view.byteLength)) {
      if (packet.kind === 'info' && chunk.id === 1) {
        if (chunk.children || packet.systemName !== undefined) return null;
        packet.systemName = decoder.decode(bytes.subarray(chunk.body, chunk.end));
      }
      if (chunk.id !== listId) continue;
      if (!chunk.children || hasList) return null;
      hasList = true;
      const ids = new Set<number>();
      for (const row of chunks(view, chunk.body, chunk.end)) {
        if (!row.children || ids.has(row.id)) return null;
        ids.add(row.id);
        if (packet.kind === 'info') {
          const tracker = readInfoTracker(view, bytes, row.id, row.body, row.end);
          if (!tracker) return null;
          packet.trackers.push(tracker);
        } else {
          const tracker = readDataTracker(view, row.id, row.body, row.end);
          if (!tracker) return null;
          packet.trackers.push(tracker);
        }
      }
    }
    return packet;
  } catch {
    // A fatal UTF-8 error or invalid backing buffer is a malformed datagram.
    return null;
  }
}

type TimestampInput = bigint | number;
interface EncodeHeader {
  timestampUs: TimestampInput;
  frameId: number;
  framePacketCount?: number;
  versionLow?: number;
}
type EncodeTracker = Omit<PsnDataTracker, 'timestampUs'> & { timestampUs?: TimestampInput };

function requireInt(value: number, max: number, min = 0): void {
  if (!Number.isInteger(value) || value < min || value > max) throw new RangeError('Invalid PSN integer field.');
}

function uint64(value: TimestampInput): bigint {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) throw new RangeError('Invalid PSN timestamp.');
  const timestamp = BigInt(value);
  if (timestamp < 0 || timestamp > MAX_UINT64) throw new RangeError('Invalid PSN timestamp.');
  return timestamp;
}

function chunkBytes(id: number, parts: readonly Uint8Array[], children = false): Uint8Array {
  requireInt(id, 0xffff);
  const length = parts.reduce((total, part) => total + part.byteLength, 0);
  if (length + CHUNK_BYTES > PSN_MAX_PACKET_BYTES) throw new RangeError('PSN packet exceeds 1500 bytes.');
  const bytes = new Uint8Array(length + CHUNK_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint16(0, id, true);
  view.setUint16(2, length | (children ? CHILDREN : 0), true);
  let offset = CHUNK_BYTES;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.byteLength;
  }
  return bytes;
}

function encodeHeader({ timestampUs, frameId, framePacketCount = 1, versionLow = 3 }: EncodeHeader): Uint8Array {
  requireInt(versionLow, 3);
  requireInt(frameId, 255);
  requireInt(framePacketCount, 255, 1);
  const bytes = new Uint8Array(HEADER_BYTES);
  const view = new DataView(bytes.buffer);
  view.setBigUint64(0, uint64(timestampUs), true);
  bytes.set([2, versionLow, frameId, framePacketCount], 8);
  return chunkBytes(0, [bytes]);
}

function encodeFloats(id: number, values: readonly number[]): Uint8Array {
  const bytes = new Uint8Array(4 * values.length);
  const view = new DataView(bytes.buffer);
  values.forEach((value, index) => {
    if (!Number.isFinite(Math.fround(value))) throw new RangeError('Invalid PSN float field.');
    view.setFloat32(4 * index, value, true);
  });
  return chunkBytes(id, [bytes]);
}

function encodeDataTracker(tracker: EncodeTracker): Uint8Array {
  const fields: Uint8Array[] = [];
  vectorFields.forEach((field, id) => {
    const value = field && tracker[field];
    if (value) fields.push(encodeFloats(id, [value.x, value.y, value.z]));
  });
  if (tracker.validity !== undefined) {
    if (tracker.validity < 0 || tracker.validity > 1) throw new RangeError('Invalid PSN validity.');
    fields.push(encodeFloats(3, [tracker.validity]));
  }
  if (tracker.timestampUs !== undefined) {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setBigUint64(0, uint64(tracker.timestampUs), true);
    fields.push(chunkBytes(6, [bytes]));
  }
  return chunkBytes(tracker.id, fields, true);
}

function encodeTrackerList<T extends { id: number }>(id: number, trackers: readonly T[], encode: (tracker: T) => Uint8Array) {
  if (trackers.length > PSN_MAX_PACKET_BYTES / CHUNK_BYTES || new Set(trackers.map(row => row.id)).size !== trackers.length) {
    throw new RangeError('Invalid PSN tracker list.');
  }
  return chunkBytes(id, trackers.map(encode), true);
}

export function encodePsnDataPacket(packet: EncodeHeader & { trackers: readonly EncodeTracker[] }): Uint8Array {
  return chunkBytes(PSN_DATA_PACKET, [encodeHeader(packet), encodeTrackerList(1, packet.trackers, encodeDataTracker)], true);
}

export function encodePsnInfoPacket(packet: EncodeHeader & { systemName?: string; trackers: readonly PsnInfoTracker[] }): Uint8Array {
  const fields = [encodeHeader(packet)];
  if (packet.systemName !== undefined) fields.push(chunkBytes(1, [encoder.encode(packet.systemName)]));
  fields.push(encodeTrackerList(2, packet.trackers, tracker => chunkBytes(tracker.id,
    tracker.name === undefined ? [] : [chunkBytes(0, [encoder.encode(tracker.name)])], true)));
  return chunkBytes(PSN_INFO_PACKET, fields, true);
}
