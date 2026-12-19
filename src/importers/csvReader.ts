/**
 * Wave F hardened streaming RFC 4180 CSV reader (lazy-only; shared by F2–F6 cue-sheet / firing-script importers).
 *
 * Defensive by construction: <= 64 columns, <= 4 KiB per field, <= 16 KiB per record, UTF-8 BOM strip,
 * UTF-16LE BOM detection (UTF-16BE rejected), NUL rejection, spreadsheet formula-prefix stripping on text cells,
 * strict finite-number parsing, `Map`-based header lookup (no prototype pollution) and AbortSignal support.
 * Imported data is only ever used to author a VIRTUAL PREVIEW.
 */
export const CSV_READER_SENTINEL = 'stageforge.import.csv.v1';

export const CSV_LIMITS = Object.freeze({
  maxColumns: 64,
  maxFieldChars: 4096,
  maxRecordChars: 16384,
  maxRows: 100_000,
  /** Total encoded input cap, enforced BEFORE decoding or buffering (`M6`). */
  maxBytes: 8 * 1024 * 1024,
});

const CSV_DELIMITERS: readonly string[] = [',', ';', '\t'];

export class CsvFormatError extends Error {
  constructor(message: string, readonly line: number) {
    super(`CSV line ${line}: ${message}`);
    this.name = 'CsvFormatError';
  }
}

export interface CsvReadOptions {
  /** Treat the first record as a header row (default true). */
  header?: boolean;
  /** `'auto'` (streams only) picks the delimiter from the first non-blank logical line, ignoring quoted text. */
  delimiter?: ',' | ';' | '\t' | 'auto';
  maxColumns?: number;
  maxFieldChars?: number;
  maxRecordChars?: number;
  maxRows?: number;
  /** Total input size cap in bytes (default and maximum 8 MiB), checked before decoding/allocation. */
  maxBytes?: number;
  /** Strip leading `= + - @` from non-numeric text cells (default true). */
  stripFormulaPrefixes?: boolean;
  signal?: AbortSignal;
}

export interface CsvTable {
  headers: string[];
  rows: string[][];
  /** Case-sensitive trimmed header → column index (a `Map`, never a plain object). */
  index: ReadonlyMap<string, number>;
  /** Read a cell by header name; `undefined` when the header does not exist. */
  get(row: readonly string[], header: string): string | undefined;
}

const NUMBER_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

/** Strict finite-number parse: no hex, no `Infinity`, no blanks, no trailing junk. Returns `null` otherwise. */
export function parseFiniteNumber(text: string | undefined | null): number | null {
  if (typeof text !== 'string') return null;
  const trimmed = text.trim();
  if (!trimmed || trimmed.length > 64 || !NUMBER_RE.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** Neutralize spreadsheet formula injection on text cells (`=cmd|...`, `@SUM(...)`, `+1+2`, `-2+3`). */
export function stripFormulaPrefix(cell: string): string {
  if (!cell || parseFiniteNumber(cell) !== null) return cell;
  return cell.replace(/^[\s=+\-@]+/u, (prefix) => (/[=+\-@]/u.test(prefix) ? '' : prefix));
}

function abortError(): Error {
  const error = new Error('CSV import was cancelled.');
  error.name = 'AbortError';
  return error;
}

interface ResolvedOptions {
  delimiter: string;
  maxColumns: number;
  maxFieldChars: number;
  maxRecordChars: number;
  maxRows: number;
  maxBytes: number;
  signal?: AbortSignal;
}

function resolve(options: CsvReadOptions): ResolvedOptions {
  const cap = (value: number | undefined, fallback: number) =>
    value !== undefined && Number.isSafeInteger(value) && value > 0 ? Math.min(value, fallback) : fallback;
  const delimiter = options.delimiter === 'auto' ? ',' : options.delimiter ?? ',';
  // Runtime guard: untyped callers (importers, tests) must not smuggle quotes, newlines or multi-char delimiters.
  if (!CSV_DELIMITERS.includes(delimiter)) throw new RangeError('CSV delimiter must be a comma, semicolon or tab.');
  return {
    delimiter,
    maxColumns: cap(options.maxColumns, CSV_LIMITS.maxColumns),
    maxFieldChars: cap(options.maxFieldChars, CSV_LIMITS.maxFieldChars),
    maxRecordChars: cap(options.maxRecordChars, CSV_LIMITS.maxRecordChars),
    maxRows: cap(options.maxRows, CSV_LIMITS.maxRows),
    maxBytes: cap(options.maxBytes, CSV_LIMITS.maxBytes),
    signal: options.signal,
  };
}

/** Incremental RFC 4180 state machine. Feed decoded text chunks; records are delivered via `onRecord`. */
class CsvTokenizer {
  private field = '';
  private record: string[] = [];
  private recordChars = 0;
  private inQuotes = false;
  private quoteClosed = false;
  private pendingQuote = false;
  private pendingCr = false;
  private fieldStarted = false;
  /** Any quote opened in the current record (a lone `""` line is a 1-empty-field record, not a blank line). */
  private recordQuoted = false;
  /** Current PHYSICAL 1-based line (newlines inside quoted fields count; CRLF counts once). */
  private line = 1;
  /** Physical line the current record started on (0 = no record in progress). */
  private recordLine = 0;
  private breakPending = false;
  private prevCr = false;
  private records = 0;
  private started = false;

  constructor(private readonly opts: ResolvedOptions, private readonly onRecord: (record: string[], line: number) => void) {}

  private fail(message: string): never {
    throw new CsvFormatError(message, this.line);
  }

  private pushChar(ch: string) {
    this.field += ch;
    this.recordChars++;
    if (this.field.length > this.opts.maxFieldChars) this.fail(`field exceeds ${this.opts.maxFieldChars} characters`);
    if (this.recordChars > this.opts.maxRecordChars) this.fail(`record exceeds ${this.opts.maxRecordChars} characters`);
  }

  private endField() {
    if (this.record.length >= this.opts.maxColumns) this.fail(`record exceeds ${this.opts.maxColumns} columns`);
    this.record.push(this.field);
    this.field = '';
    this.fieldStarted = false;
    this.quoteClosed = false;
  }

  private endRecord() {
    if (this.opts.signal?.aborted) throw abortError();
    this.endField();
    const record = this.record;
    const line = this.recordLine || this.line;
    const blank = record.length === 1 && record[0] === '' && !this.recordQuoted;
    this.record = [];
    this.recordChars = 0;
    this.recordQuoted = false;
    this.recordLine = 0;
    if (!blank) {
      if (++this.records > this.opts.maxRows) this.fail(`file exceeds ${this.opts.maxRows} rows`);
      this.onRecord(record, line);
    }
  }

  push(chunk: string) {
    if (this.opts.signal?.aborted) throw abortError();
    let text = chunk;
    if (!this.started && text.length) {
      this.started = true;
      if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    }
    const delimiter = this.opts.delimiter;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (this.breakPending) {
        this.line++;
        this.breakPending = false;
      }
      this.breakPending = ch === '\n' ? !this.prevCr : ch === '\r';
      this.prevCr = ch === '\r';
      if (!this.recordLine) this.recordLine = this.line;
      if (ch === '\u0000') this.fail('contains a NUL character');
      if (this.pendingCr) {
        this.pendingCr = false;
        if (ch === '\n') continue;
      }
      if (this.inQuotes) {
        if (this.pendingQuote) {
          this.pendingQuote = false;
          if (ch === '"') {
            this.pushChar('"');
            continue;
          }
          this.inQuotes = false;
          this.quoteClosed = true;
          // fall through: handle `ch` as an unquoted character after the closing quote
        } else {
          if (ch === '"') this.pendingQuote = true;
          else this.pushChar(ch); // delimiters and newlines inside quotes stay in the field
          continue;
        }
      }
      if (ch === delimiter) {
        this.endField();
      } else if (ch === '\n' || ch === '\r') {
        this.endRecord();
        if (ch === '\r') this.pendingCr = true;
      } else if (ch === '"') {
        if (this.fieldStarted || this.quoteClosed) this.fail('has a quote inside an unquoted field');
        this.inQuotes = true;
        this.recordQuoted = true;
        this.fieldStarted = true;
      } else {
        if (this.quoteClosed) this.fail('has characters after a closing quote');
        this.fieldStarted = true;
        this.pushChar(ch);
      }
    }
  }

  end() {
    if (this.opts.signal?.aborted) throw abortError();
    if (this.inQuotes && !this.pendingQuote) this.fail('ends inside a quoted field');
    this.inQuotes = false;
    this.pendingQuote = false;
    if (this.fieldStarted || this.field || this.record.length || this.quoteClosed) this.endRecord();
  }
}

function buildTable(records: string[][], lines: number[], options: CsvReadOptions): CsvTable {
  const strip = options.stripFormulaPrefixes ?? true;
  const header = options.header ?? true;
  const clean = (cell: string) => (strip ? stripFormulaPrefix(cell) : cell);
  const headers = header ? (records[0] ?? []).map((h) => clean(h).trim()) : [];
  const index = new Map<string, number>();
  headers.forEach((name, i) => {
    if (name && !index.has(name)) index.set(name, i);
  });
  const body = header ? records.slice(1) : records;
  const width = header ? headers.length : 0;
  const rows = body.map((record, r) => {
    if (header && record.length > width) {
      throw new CsvFormatError(`row has ${record.length} fields but the header has ${width}`, lines[r + 1] ?? r + 2);
    }
    const row = record.map(clean);
    while (header && row.length < width) row.push('');
    return row;
  });
  return {
    headers,
    rows,
    index,
    get: (row, name) => {
      const i = index.get(name);
      return i === undefined ? undefined : row[i];
    },
  };
}

/** UTF-8 byte length of `text`, stopping early once it exceeds `limit` (no allocation). */
function utf8LengthUpTo(text: string, limit: number): number {
  if (text.length > limit) return text.length;
  let bytes = 0;
  for (let i = 0; i < text.length && bytes <= limit; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

function tooLarge(maxBytes: number): CsvFormatError {
  return new CsvFormatError(`file exceeds ${maxBytes} bytes`, 1);
}

/** Parse a complete CSV string (rejected before tokenizing when its UTF-8 size exceeds `maxBytes`). */
export function parseCsvText(text: string, options: CsvReadOptions = {}): CsvTable {
  const resolved = resolve(options);
  if (typeof text !== 'string') throw new TypeError('CSV text must be a string.');
  if (utf8LengthUpTo(text, resolved.maxBytes) > resolved.maxBytes) throw tooLarge(resolved.maxBytes);
  const records: string[][] = [];
  const lines: number[] = [];
  const tokenizer = new CsvTokenizer(resolved, (record, line) => {
    records.push(record);
    lines.push(line);
  });
  tokenizer.push(text);
  tokenizer.end();
  return buildTable(records, lines, options);
}

function detectEncoding(head: Uint8Array): { label: 'utf-8' | 'utf-16le'; skip: number } {
  if (head.length >= 2 && head[0] === 0xfe && head[1] === 0xff) {
    throw new CsvFormatError('UTF-16BE files are not supported; save as UTF-8', 1);
  }
  if (head.length >= 2 && head[0] === 0xff && head[1] === 0xfe) return { label: 'utf-16le', skip: 2 };
  if (head.length >= 3 && head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) return { label: 'utf-8', skip: 3 };
  return { label: 'utf-8', skip: 0 };
}

/**
 * Pick the delimiter from the first non-blank logical line of `text` (newlines inside quotes do not end it).
 * Returns null while that line is still incomplete and `final` is false. Comma wins whenever the line has one; no delimiter at all falls back to a comma.
 */
function detectDelimiter(text: string, final: boolean): ',' | ';' | '\t' | null {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  let started = false;
  let complete = final;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') { inQuotes = !inQuotes; started = true; continue; }
    if (inQuotes) continue;
    if (ch === '\n' || ch === '\r') {
      if (started) { complete = true; break; }
      continue;
    }
    if (ch === ',' || ch === ';' || ch === '\t') { counts[ch]++; started = true; continue; }
    if (ch !== ' ' && ch !== '\uFEFF') started = true;
    if (i > CSV_LIMITS.maxRecordChars) { complete = true; break; }
  }
  if (!complete) return null;
  // A header that splits on commas is a comma file (semicolons may sit inside its names); otherwise the commoner of `;` / tab.
  if (counts[','] > 0 || (counts[';'] === 0 && counts['\t'] === 0)) return ',';
  return counts['\t'] > counts[';'] ? '\t' : ';';
}

export type CsvByteSource = ReadableStream<Uint8Array> | AsyncIterable<Uint8Array | string> | Iterable<Uint8Array | string>;

async function* iterate(source: CsvByteSource): AsyncGenerator<Uint8Array | string> {
  if (typeof (source as ReadableStream<Uint8Array>).getReader === 'function') {
    const reader = (source as ReadableStream<Uint8Array>).getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        if (value) yield value;
      }
    } finally {
      reader.releaseLock();
    }
  }
  yield* source as AsyncIterable<Uint8Array | string>;
}

/** Stream-parse CSV bytes (or decoded string chunks) with BOM/encoding detection and abort support. */
export async function parseCsvStream(source: CsvByteSource, options: CsvReadOptions = {}): Promise<CsvTable> {
  const resolved = resolve(options);
  const records: string[][] = [];
  const lines: number[] = [];
  const tokenizer = new CsvTokenizer(resolved, (record, line) => {
    records.push(record);
    lines.push(line);
  });
  let decoder: TextDecoder | null = null;
  let head: Uint8Array | null = new Uint8Array(0);
  // `delimiter: 'auto'`: hold decoded text until the first logical line is complete, pick the delimiter, then tokenize once.
  let sniff: string | null = options.delimiter === 'auto' ? '' : null;
  const pushText = (text: string, final = false) => {
    if (sniff === null) {
      tokenizer.push(text);
      return;
    }
    sniff += text;
    const found = detectDelimiter(sniff, final);
    if (!found) return;
    resolved.delimiter = found;
    const buffered = sniff;
    sniff = null;
    tokenizer.push(buffered);
  };
  let totalBytes = 0;
  // `M6`: count every chunk BEFORE it is joined, decoded or buffered.
  const account = (bytes: number) => {
    totalBytes += bytes;
    if (totalBytes > resolved.maxBytes) throw tooLarge(resolved.maxBytes);
  };
  // `L2`: `fatal: true` decode failures surface as CsvFormatError, not a bare TypeError.
  const decode = (bytes?: Uint8Array, stream = false) => {
    try {
      return bytes ? decoder!.decode(bytes, { stream }) : decoder!.decode();
    } catch (error) {
      if (error instanceof TypeError) throw new CsvFormatError('is not valid text in its detected encoding', 1);
      throw error;
    }
  };
  const feedBytes = (bytes: Uint8Array, final: boolean) => {
    if (head) {
      const joined = new Uint8Array(head.length + bytes.length);
      joined.set(head);
      joined.set(bytes, head.length);
      if (joined.length < 3 && !final) {
        head = joined;
        return;
      }
      const { label, skip } = detectEncoding(joined);
      head = null;
      decoder = new TextDecoder(label, { fatal: true });
      bytes = joined.subarray(skip);
    }
    pushText(decode(bytes, !final));
  };
  for await (const chunk of iterate(source)) {
    if (resolved.signal?.aborted) throw abortError();
    if (typeof chunk === 'string') {
      if (head && head.length) throw new CsvFormatError('mixes byte and text chunks', 1);
      account(utf8LengthUpTo(chunk, resolved.maxBytes - totalBytes));
      head = null;
      pushText(chunk);
    } else {
      account(chunk.byteLength);
      feedBytes(chunk, false);
    }
  }
  if (head) feedBytes(new Uint8Array(0), true);
  else if (decoder) pushText(decode());
  pushText('', true);
  tokenizer.end();
  return buildTable(records, lines, options);
}
