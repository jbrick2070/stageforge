import { useEffect, useState } from 'react';
import { formatNumericDraft, numericInputStep, numericInputStepAttr, resolveNumericCommit, stepNumericDraft } from './numericDraft';

export interface NumericDraftInputProps {
  label: string;
  value: number;
  min: number;
  max: number;
  /** Arrow-key increment for decimal fields; integer fields always step by 1. */
  step?: number;
  integer?: boolean;
  unit?: string;
  onCommit: (next: number) => void;
}

/**
 * Number box used by the venue editors. The draft lives in local text state and
 * is committed once on Enter or blur; blank or incomplete text restores the
 * previous value rather than committing zero.
 */
export function NumericDraftInput({
  label,
  value,
  min,
  max,
  step = 0.05,
  integer = false,
  unit = 'm',
  onCommit,
}: NumericDraftInputProps) {
  const [text, setText] = useState(() => formatNumericDraft(value, integer));
  useEffect(() => {
    setText(formatNumericDraft(value, integer));
  }, [value, integer]);

  const commit = (raw: string) => {
    const outcome = resolveNumericCommit(raw, value, { min, max, integer });
    setText(outcome.text);
    if (outcome.commit !== undefined) {
      onCommit(outcome.commit);
    }
  };

  return (
    <label className="sd-field">
      <span>{label}</span>
      <div className="sd-input-unit">
        <input
          type="number"
          aria-label={label}
          min={min}
          max={max}
          step={numericInputStepAttr(integer)}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={(e) => commit(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
              const stepped = stepNumericDraft(e.currentTarget.value, e.key === 'ArrowUp' ? 1 : -1, numericInputStep(step, integer, 0.05), { min, max, integer });
              if (stepped !== undefined) {
                e.preventDefault();
                setText(stepped);
              }
            } else if (e.key === 'Enter') {
              e.preventDefault();
              commit(e.currentTarget.value);
            }
          }}
        />
        {unit && <span>{unit}</span>}
      </div>
    </label>
  );
}
