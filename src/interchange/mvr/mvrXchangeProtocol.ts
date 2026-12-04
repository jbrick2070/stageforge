/** DIN SPEC 15801 MVR 1.6, TCP packet and message definition. */
export const MVR_XCHANGE_MAGIC = 778682;
export const MVR_XCHANGE_HEADER_BYTES = 28;
export const MAX_JSON_BYTES = 32 * 1024;
export const MAX_MVR_BYTES = 32 * 1024 * 1024;
export const MAX_MVR_XCHANGE_OFFERS = 16;
export const MVR_XCHANGE_FILE_CHUNK_BYTES = 64 * 1024;

export interface MvrXchangeCommit {
  Type: 'MVR_COMMIT';
  verMajor: number;
  verMinor: number;
  FileSize: number;
  FileUUID: string;
  StationUUID: string;
  ForStationsUUID?: string[];
  Comment?: string;
  FileName?: string;
}

interface Station {
  Provider: string;
  StationName: string;
  StationUUID: string;
  verMajor: number;
  verMinor: number;
  Commits?: MvrXchangeCommit[];
  /** Direct TCP peers can advertise a listener for an isolated, cancellable transfer. */
  StageForgeListenPort?: number;
}

export type MvrXchangeMessage =
  | ({ Type: 'MVR_JOIN' } & Station)
  | ({ Type: 'MVR_JOIN_RET'; OK: true; Message?: string } & Station)
  | { Type: 'MVR_JOIN_RET'; OK: false; Message?: string }
  | { Type: 'MVR_LEAVE'; FromStationUUID: string }
  | MvrXchangeCommit
  | { Type: 'MVR_REQUEST'; FileUUID?: string; FromStationUUID?: string[]; StageForgeSenderUUID?: string }
  | { Type: 'MVR_LEAVE_RET' | 'MVR_COMMIT_RET' | 'MVR_REQUEST_RET'; OK: boolean; Message?: string };

export type MvrXchangeFrame =
  | { type: 'json'; message: MvrXchangeMessage }
  | { type: 'file'; bytes: Uint8Array | null };

const UUID = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028-\u202e\u2066-\u2069]/u;
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export function isMvrXchangeUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID.test(value);
}

function uuid(value: unknown): string {
  if (!isMvrXchangeUuid(value)) throw new Error('Invalid MVR-xchange UUID.');
  return value.toLowerCase();
}

function uuidList(value: unknown): string[] {
  if (value === undefined || value === '') return [];
  if (typeof value === 'string') return [uuid(value)];
  if (!Array.isArray(value) || value.length > MAX_MVR_XCHANGE_OFFERS) throw new Error('Invalid MVR-xchange station list.');
  return value.map(uuid);
}

function field(value: unknown, max: number, required = false): string {
  if (value === undefined && !required) return '';
  if (typeof value !== 'string' || value.length > max || (required && !value.trim()) || CONTROL.test(value)) {
    throw new Error('Invalid MVR-xchange text field.');
  }
  return value;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid MVR-xchange JSON message.');
  return value as Record<string, unknown>;
}

function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error('Invalid MVR-xchange numeric field.');
  }
  return value;
}

function versions(value: Record<string, unknown>, defaults: boolean) {
  return {
    verMajor: integer(value.verMajor === undefined && defaults ? 0 : value.verMajor, 0, 255),
    verMinor: integer(value.verMinor === undefined && defaults ? 0 : value.verMinor, 0, 255),
  };
}

function commit(value: Record<string, unknown>): MvrXchangeCommit {
  if (value.Type !== 'MVR_COMMIT') throw new Error('Invalid MVR-xchange commit.');
  const fileName = field(value.FileName, 255);
  if (/[\\/:]/.test(fileName) || fileName === '.' || fileName === '..') throw new Error('Invalid MVR-xchange file name.');
  return {
    Type: 'MVR_COMMIT', ...versions(value, false), FileSize: integer(value.FileSize, 1, MAX_MVR_BYTES),
    StationUUID: uuid(value.StationUUID), FileUUID: uuid(value.FileUUID),
    ForStationsUUID: uuidList(value.ForStationsUUID), FileName: fileName, Comment: field(value.Comment, 1024),
  };
}

function station(value: Record<string, unknown>): Station {
  const commits = value.Commits ?? [];
  if (!Array.isArray(commits) || commits.length > MAX_MVR_XCHANGE_OFFERS) throw new Error('Too many MVR-xchange commits.');
  const listenPort = value.StageForgeListenPort;
  return {
    ...versions(value, true), StationUUID: uuid(value.StationUUID), StationName: field(value.StationName, 128, true),
    Provider: field(value.Provider, 128, value.Type === 'MVR_JOIN'), Commits: commits.map(item => commit(record(item))),
    ...(listenPort === undefined ? {} : { StageForgeListenPort: integer(listenPort, 1, 65535) }),
  };
}

function response(value: Record<string, unknown>): { OK: boolean; Message: string } {
  if (typeof value.OK !== 'boolean') throw new Error('Invalid MVR-xchange response status.');
  return { OK: value.OK, Message: field(value.Message, 1024) };
}

export function validateMvrXchangeMessage(input: unknown): MvrXchangeMessage {
  const value = record(input);
  const Type = value.Type;
  switch (Type) {
    case 'MVR_JOIN': return { Type, ...station(value) };
    case 'MVR_JOIN_RET': {
      const { OK, Message } = response(value);
      return OK ? { Type, OK, Message, ...station(value) } : { Type, OK, Message };
    }
    case 'MVR_LEAVE': return { Type, FromStationUUID: uuid(value.FromStationUUID ?? value.StationUUID) };
    case 'MVR_COMMIT': return commit(value);
    case 'MVR_REQUEST': return {
      Type, FromStationUUID: uuidList(value.FromStationUUID),
      ...(value.FileUUID === undefined || value.FileUUID === '' ? {} : { FileUUID: uuid(value.FileUUID) }),
      ...(value.StageForgeSenderUUID === undefined ? {} : { StageForgeSenderUUID: uuid(value.StageForgeSenderUUID) }),
    };
    case 'MVR_LEAVE_RET':
    case 'MVR_COMMIT_RET':
    case 'MVR_REQUEST_RET': return { Type, ...response(value) };
    default: throw new Error('Unknown MVR-xchange JSON message type.');
  }
}

function parseJson(bytes: Uint8Array): MvrXchangeMessage {
  let parsed: unknown;
  try {
    const json = decoder.decode(bytes);
    let quoted = false;
    let escaped = false;
    let depth = 0;
    let entries = 0;
    for (const char of json) {
      if (quoted) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === '{' || char === '[') {
        if (++depth > 8) throw new Error('JSON nesting exceeds limit.');
      } else if (char === '}' || char === ']') depth--;
      else if ((char === ':' || char === ',') && ++entries > 1024) throw new Error('JSON entry count exceeds limit.');
    }
    parsed = JSON.parse(json);
  } catch {
    throw new Error('Invalid or excessively complex MVR-xchange JSON payload.');
  }
  return validateMvrXchangeMessage(parsed);
}

interface FrameDecoderOptions {
  /** Runs after the bounded binary header is validated and before a File payload is allocated. */
  admitFile?: (length: number) => boolean;
}

/** Keeps at most a fixed header and one admitted payload across TCP reads. */
export class MvrXchangeFrameDecoder {
  private readonly header = new Uint8Array(MVR_XCHANGE_HEADER_BYTES);
  private readonly view = new DataView(this.header.buffer);
  private headerRead = 0;
  private type = 0;
  private length = 0;
  private payloadRead = 0;
  private payload: Uint8Array | null = null;
  private failed = false;
  private readonly options: FrameDecoderOptions;

  constructor(options: FrameDecoderOptions = {}) {
    this.options = options;
  }

  get inProgress(): boolean { return this.headerRead > 0; }
  get fileBytesRead(): number { return this.type === 1 ? this.payloadRead : 0; }

  /** Drop an already-admitted file buffer while consuming the remainder of its frame. */
  discardFile(): void {
    if (this.type === 1) this.payload = null;
  }

  private readHeader(): void {
    if (this.view.getUint32(0) !== MVR_XCHANGE_MAGIC) throw new Error('Invalid MVR-xchange header magic.');
    if (this.view.getUint32(4) !== 1) throw new Error('Unsupported MVR-xchange header version.');
    if (this.view.getUint32(8) !== 0 || this.view.getUint32(12) !== 1) throw new Error('Unsupported MVR-xchange packet numbering.');
    this.type = this.view.getUint32(16);
    if (this.type !== 0 && this.type !== 1) throw new Error('Invalid MVR-xchange packet type.');
    const length = this.view.getBigUint64(20);
    const limit = this.type === 0 ? MAX_JSON_BYTES : MAX_MVR_BYTES;
    if (length === 0n || length > BigInt(limit)) throw new Error(`MVR-xchange payload length is outside the ${limit}-byte limit.`);
    this.length = Number(length);
    const keep = this.type === 0 || this.options.admitFile?.(this.length) !== false;
    this.payload = keep ? new Uint8Array(this.length) : null;
  }

  read(chunk: Uint8Array, emit: (frame: MvrXchangeFrame) => void): void {
    if (this.failed) throw new Error('MVR-xchange decoder is closed after a protocol error.');
    try {
      let offset = 0;
      while (offset < chunk.length) {
        if (this.headerRead < this.header.length) {
          const take = Math.min(this.header.length - this.headerRead, chunk.length - offset);
          this.header.set(chunk.subarray(offset, offset + take), this.headerRead);
          this.headerRead += take;
          offset += take;
          if (this.headerRead < this.header.length) return;
          this.readHeader();
        }
        const take = Math.min(this.length - this.payloadRead, chunk.length - offset);
        this.payload?.set(chunk.subarray(offset, offset + take), this.payloadRead);
        this.payloadRead += take;
        offset += take;
        if (this.payloadRead < this.length) return;
        const frame: MvrXchangeFrame = this.type === 0
          ? { type: 'json', message: parseJson(this.payload!) }
          : { type: 'file', bytes: this.payload };
        this.headerRead = this.length = this.payloadRead = 0;
        this.payload = null;
        emit(frame);
      }
    } catch (error) {
      this.failed = true;
      this.payload = null;
      throw error;
    }
  }

  push(chunk: Uint8Array): MvrXchangeFrame[] {
    const frames: MvrXchangeFrame[] = [];
    this.read(chunk, frame => frames.push(frame));
    return frames;
  }

  finish(): void {
    if (this.inProgress) throw new Error('Incomplete MVR-xchange frame.');
  }
}

export function encodeMvrXchangeHeader(type: 0 | 1, length: number): Uint8Array {
  if (type !== 0 && type !== 1) throw new Error('Invalid MVR-xchange packet type.');
  integer(length, 1, type === 0 ? MAX_JSON_BYTES : MAX_MVR_BYTES);
  const bytes = new Uint8Array(MVR_XCHANGE_HEADER_BYTES);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, MVR_XCHANGE_MAGIC);
  view.setUint32(4, 1);
  view.setUint32(12, 1);
  view.setUint32(16, type);
  view.setBigUint64(20, BigInt(length));
  return bytes;
}

export function encodeMvrXchangeMessage(message: MvrXchangeMessage): Uint8Array {
  const payload = encoder.encode(JSON.stringify(validateMvrXchangeMessage(message)));
  const header = encodeMvrXchangeHeader(0, payload.length);
  const bytes = new Uint8Array(header.length + payload.length);
  bytes.set(header);
  bytes.set(payload, header.length);
  return bytes;
}

/** Yield TCP chunks for a single numbered File packet without copying its body. */
export function* encodeMvrXchangeFile(bytes: Uint8Array): Generator<Uint8Array> {
  yield encodeMvrXchangeHeader(1, bytes.length);
  for (let offset = 0; offset < bytes.length; offset += MVR_XCHANGE_FILE_CHUNK_BYTES) {
    yield bytes.subarray(offset, offset + MVR_XCHANGE_FILE_CHUNK_BYTES);
  }
}
