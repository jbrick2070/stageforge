/**
 * RFC 4180 CSV serialization helpers with spreadsheet formula-injection neutralization.
 *
 * Prefix leading formula characters and tabs or returns with a single quote.
 * Free-form text exports can also guard formulas preceded by whitespace or format characters.
 */

const FORMULA_START = /^[=+@\-\t\r]/;
const FREE_TEXT_FORMULA_START = /^(?:[\t\r\n]|[\s\p{Cf}]*[=+@-])/u;

export type CsvValue = string | number | null | undefined;

/** Quote every value (matching legacy patchCsv.ts byte-for-byte). */
export function csvQuotedCell(value: string | number, formulaStart = FORMULA_START): string {
  const text = typeof value === 'string' && formulaStart.test(value) ? `'${value}` : String(value);
  return `"${text.replaceAll('"', '""')}"`;
}

/**
 * Format a spreadsheet-friendly cell:
 * - null / undefined / empty string -> empty cell
 * - finite numbers -> unquoted numeric literal (preserves numeric sorting & negative numbers)
 * - strings -> formula-neutralized and RFC 4180 quoted when needed (or always quoted for text)
 */
export function csvCell(value: CsvValue, formulaStart = FORMULA_START): string {
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number') {
    return Number.isFinite(value) ? String(value) : '';
  }
  const safe = formulaStart.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe) || safe !== value) {
    return `"${safe.replaceAll('"', '""')}"`;
  }
  return safe;
}

export function formatCsv(
  rows: readonly (readonly CsvValue[])[],
  options: { bom?: boolean; quoteAll?: boolean; guardFreeText?: boolean } = {},
): string {
  const formulaStart = options.guardFreeText ? FREE_TEXT_FORMULA_START : FORMULA_START;
  const encode = options.quoteAll
    ? (v: CsvValue) => csvQuotedCell(v ?? '', formulaStart)
    : (v: CsvValue) => csvCell(v, formulaStart);
  const body = rows.map((row) => row.map(encode).join(',')).join('\r\n') + '\r\n';
  return options.bom ? `\uFEFF${body}` : body;
}
