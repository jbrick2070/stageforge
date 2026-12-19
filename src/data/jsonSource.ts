/** Single-pass JSON source reader shared by every document open path (BOM, byte limit, one parse). */
const encoder = new TextEncoder();

export function stripBom(source: string): string {
  return source.charCodeAt(0) === 0xfeff ? source.slice(1) : source;
}

/** UTF-8 length check that only encodes when the UTF-16 length cannot prove the limit is met. */
export function exceedsUtf8Limit(text: string, maxBytes: number): boolean {
  if (text.length > maxBytes) return true;
  if (text.length * 3 <= maxBytes) return false; // at most 3 UTF-8 bytes per UTF-16 unit
  return encoder.encode(text).length > maxBytes;
}

export interface JsonSourceMessages { tooLarge: string; invalid: string }

export function readJsonSource(
  source: string, maxBytes: number, messages: JsonSourceMessages,
): { text: string; value: unknown } {
  const text = stripBom(source);
  if (exceedsUtf8Limit(text, maxBytes)) throw new Error(messages.tooLarge);
  try { return { text, value: JSON.parse(text) }; }
  catch { throw new Error(messages.invalid); }
}
