/**
 * Shared draft parsing for numeric text boxes. Editors keep the typed text in
 * state and call {@link parseNumericDraft} once on Enter or blur, so blank,
 * "-" or other incomplete input restores the previous value instead of
 * committing zero or the minimum, and only one history entry is written.
 */

export interface NumericDraftSpec {
  min: number;
  max: number;
  integer?: boolean;
}

export type NumericDraftResult =
  | { ok: true; value: number }
  | { ok: false };

export function formatNumericDraft(value: number, integer = false): string {
  return String(integer ? Math.round(value) : Number(value.toFixed(3)));
}

/** Parse and clamp a draft. Blank, "-", "." and non-finite text are rejected. */
export function parseNumericDraft(raw: string, spec: NumericDraftSpec): NumericDraftResult {
  const text = raw.trim();
  if (text === '' || !/^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(text)) return { ok: false };
  const parsed = Number(text);
  if (!Number.isFinite(parsed)) return { ok: false };
  const normalised = spec.integer ? Math.round(parsed) : Math.round(parsed * 1000) / 1000;
  return { ok: true, value: Math.max(spec.min, Math.min(spec.max, normalised)) };
}

/** Step attribute for the input element: integers always step by 1. */
export function numericInputStep(step: number | undefined, integer: boolean | undefined, fallback: number): number {
  return integer ? 1 : (step ?? fallback);
}

/** Decide what a commit should do: restore text, or commit value (only when it changed). */
export function resolveNumericCommit(
  raw: string,
  current: number,
  spec: NumericDraftSpec,
): { text: string; commit?: number } {
  const shown = formatNumericDraft(current, spec.integer);
  const result = parseNumericDraft(raw, spec);
  // Untouched text (the rounded display of a finer stored value) is not an edit: no commit, no history entry.
  if (!result.ok || raw.trim() === shown) return { text: shown };
  return {
    text: formatNumericDraft(result.value, spec.integer),
    ...(result.value !== current ? { commit: result.value } : {}),
  };
}
