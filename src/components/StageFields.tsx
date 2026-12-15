import { useState, type FormEvent } from 'react';
import type { StageMembership } from '../data/stageOrganization';

const FIELD_KEY = /^(?!(?:constructor|prototype)(?![\s\S]))[A-Za-z][A-Za-z0-9_.-]{0,31}(?![\s\S])/;
const DECIMAL_NUMBER = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i;
const INVALID_TEXT = /[\u0000-\u001f\u007f-\u009f\ud800-\udfff\ufffe\uffff]/u;
const LIMIT = 16;
type FieldValue = NonNullable<StageMembership['fields']>[string];
type FieldType = 'string' | 'number' | 'boolean';

export function StageFields({ fields = {}, onChange, onError }: {
  fields?: StageMembership['fields'];
  onChange: (fields: StageMembership['fields']) => boolean;
  onError: (message: string) => void;
}) {
  const [editing, setEditing] = useState<string>();
  const [key, setKey] = useState('');
  const [type, setType] = useState<FieldType>('string');
  const [input, setInput] = useState('');
  const keys = Object.keys(fields).sort();
  const current = editing && Object.hasOwn(fields, editing) ? editing : undefined;

  function begin(name?: string) {
    setEditing(name);
    setKey(name ?? '');
    setType(name === undefined ? 'string' : typeof fields[name] as FieldType);
    setInput(name === undefined ? '' : String(fields[name]));
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!FIELD_KEY.test(key)) return onError('Enter a field key of 1 to 32 characters. Start with a letter and use letters, digits, periods, underscores or hyphens.');
    if (key !== current && Object.hasOwn(fields, key)) return onError('That field key already exists on this object.');
    if (!current && keys.length >= LIMIT) return onError('An object can have up to 16 custom fields.');
    let value: FieldValue = input;
    if (type === 'number') {
      const decimal = input.trim();
      value = Number(decimal);
      if (!DECIMAL_NUMBER.test(decimal) || !Number.isFinite(value) || Math.abs(value) > 1e9) {
        return onError('Enter a decimal number between −1,000,000,000 and 1,000,000,000.');
      }
    } else if (type === 'boolean') {
      value = input === 'true';
    } else if ([...input].length > 256 || INVALID_TEXT.test(input)) {
      return onError('Enter up to 256 text characters without control characters.');
    }
    const next = { ...fields };
    if (current) delete next[current];
    next[key] = value;
    if (onChange(next)) begin();
  }

  function remove(name: string) {
    const next = { ...fields };
    delete next[name];
    if (onChange(keys.length === 1 ? undefined : next) && name === current) begin();
  }

  return (
    <fieldset className="space-y-1">
      <legend>Custom fields</legend>
      {keys.map(name => <div key={name} className="flex flex-wrap items-center gap-x-2">
        <span className="min-w-0 break-all">{name} ({typeof fields[name]}) · {String(fields[name])}</span>
        <button type="button" onClick={() => begin(name)} aria-label={`Edit field ${name}`}>Edit</button>
        <button type="button" onClick={() => remove(name)} aria-label={`Remove field ${name}`}>Remove</button>
      </div>)}
      <form className="space-y-1" onSubmit={save}>
        <label className="block">Field key<input value={key} onChange={event => setKey(event.target.value)} maxLength={32} /></label>
        <label className="block">Field type
          <select value={type} onChange={event => {
            const next = event.target.value as FieldType;
            setType(next);
            if (next === 'boolean' && input !== 'true' && input !== 'false') setInput('false');
          }}>
            <option value="string">Text</option><option value="number">Number</option><option value="boolean">Boolean</option>
          </select>
        </label>
        <label className="block">Field value
          {type === 'boolean' ? <select value={input} onChange={event => setInput(event.target.value)}>
            <option value="false">False</option><option value="true">True</option>
          </select> : <input value={input} maxLength={512} inputMode={type === 'number' ? 'decimal' : undefined}
            onChange={event => setInput(event.target.value)} />}
        </label>
        <button type="submit" disabled={!key || (!current && keys.length >= LIMIT)}>{current ? 'Save field' : 'Add field'}</button>
        {current && <button type="button" onClick={() => begin()}>Cancel edit</button>}
      </form>
    </fieldset>
  );
}
