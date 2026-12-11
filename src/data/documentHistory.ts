import { MAX_RETAINED_BUNDLE_ASSET_BYTES } from './bundleAssets';

export const DOCUMENT_HISTORY_LIMITS = { entries: 50, bytes: 16 * 1024 * 1024, assetBytes: MAX_RETAINED_BUNDLE_ASSET_BYTES };

type Direction = 'undo' | 'redo';

type Edit<T> = {
  before: Partial<T>;
  after: Partial<T>;
  bytes: number;
  assets: ReadonlyMap<string, number>;
  releaseAssets: () => void;
  gesture?: symbol;
};

const encoder = new TextEncoder();

function changedValues<T extends object>(before: Partial<T>, after: Partial<T>) {
  const oldValues: Partial<T> = {};
  const newValues: Partial<T> = {};
  let bytes = 0;
  for (const key of new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof T>) {
    if (Object.is(before[key], after[key])) continue;
    const oldJson = JSON.stringify(before[key]) ?? '';
    const newJson = JSON.stringify(after[key]) ?? '';
    if (oldJson === newJson) continue;
    oldValues[key] = before[key];
    newValues[key] = after[key];
    bytes += encoder.encode(oldJson).byteLength + encoder.encode(newJson).byteLength;
  }
  return { oldValues, newValues, bytes };
}

/** The caller supplies immutable authored values. Only changed fields are copied into each edit. */
export class DocumentHistory<T extends object> {
  private edits: Edit<T>[] = [];
  private cursor = 0;
  private bytes = 0;

  constructor(
    private limits = DOCUMENT_HISTORY_LIMITS,
    private retainAssets?: (state: Partial<T>) => (() => void) | undefined,
  ) {}

  get undoCount() { return this.cursor; }
  get redoCount() { return this.edits.length - this.cursor; }

  canRecord(before: Partial<T>, after: Partial<T>) {
    return changedValues(before, after).bytes <= this.limits.bytes;
  }

  clear() {
    for (const edit of this.edits) this.release(edit);
    this.edits = [];
    this.cursor = 0;
    this.bytes = 0;
  }

  record(
    before: Partial<T>, after: Partial<T>,
    assetsOf: (state: Partial<T>) => ReadonlyMap<string, number> = () => new Map(),
    gesture?: symbol,
  ): boolean {
    const previous = gesture && this.cursor === this.edits.length && this.edits.at(-1)?.gesture === gesture
      ? this.edits.at(-1) : undefined;
    if (previous) {
      before = { ...before, ...previous.before };
      after = { ...previous.after, ...after };
    }
    const { oldValues, newValues, bytes } = changedValues(before, after);
    const removePrevious = () => {
      if (!previous) return;
      this.release(this.edits.pop()!);
      this.cursor--;
    };
    if (!Object.keys(oldValues).length) {
      removePrevious();
      return false;
    }

    const assets = new Map([...assetsOf(oldValues), ...assetsOf(newValues)]);
    const totalBytes = (values: Iterable<number>) => Array.from(values).reduce((sum, size) => sum + size, 0);
    // Crossing a change too large to retain could restore references into the wrong document state.
    if (bytes > this.limits.bytes || totalBytes(assets.values()) > this.limits.assetBytes) {
      this.clear();
      return false;
    }
    const beforeState = structuredClone(oldValues);
    const afterState = structuredClone(newValues);
    const releaseBefore = this.retainAssets?.(beforeState);
    let releaseAfter: (() => void) | undefined;
    try {
      releaseAfter = this.retainAssets?.(afterState);
    } catch (error) {
      releaseBefore?.();
      throw error;
    }
    removePrevious();
    for (const edit of this.edits.splice(this.cursor)) this.release(edit);
    this.edits.push({ before: beforeState, after: afterState, bytes, assets, gesture, releaseAssets: () => {
      releaseBefore?.();
      releaseAfter?.();
    } });
    this.bytes += bytes;
    const retainedBytes = () => totalBytes(new Map(this.edits.flatMap(edit => [...edit.assets])).values());
    while (this.edits.length > this.limits.entries || this.bytes > this.limits.bytes || retainedBytes() > this.limits.assetBytes) {
      this.release(this.edits.shift()!);
    }
    this.cursor = this.edits.length;
    return true;
  }

  private release(edit: Edit<T>) {
    edit.releaseAssets();
    this.bytes -= edit.bytes;
  }

  step(direction: Direction, apply: (state: Partial<T>, from: Partial<T>) => void): boolean {
    const undo = direction === 'undo';
    const edit = this.edits[undo ? this.cursor - 1 : this.cursor];
    if (!edit) return false;
    apply(structuredClone(undo ? edit.before : edit.after), structuredClone(undo ? edit.after : edit.before));
    this.cursor += undo ? -1 : 1;
    return true;
  }

  forEachState(visit: (state: Partial<T>) => void) {
    for (const { before, after } of this.edits) {
      visit(before);
      visit(after);
    }
  }
}

/** Binary resources stay in their original storage. History holds only numeric references. */
export class HistoryAssets<T extends object> {
  private ids = new WeakMap<T, number>();
  private retained = new Map<number, { asset: T; bytes: number }>();
  private nextId = 0;

  constructor(private sizeOf: (asset: T) => number) {}

  track(asset?: T): number | undefined {
    if (!asset) return;
    let id = this.ids.get(asset);
    if (id === undefined) {
      id = ++this.nextId;
      this.ids.set(asset, id);
    }
    if (!this.retained.has(id)) this.retained.set(id, { asset, bytes: this.sizeOf(asset) });
    return id;
  }

  get(id?: number) { return id === undefined ? undefined : this.retained.get(id)?.asset; }
  bytes(id?: number) { return id === undefined ? 0 : this.retained.get(id)?.bytes ?? 0; }

  retain(ids: ReadonlySet<number | undefined>) {
    for (const id of this.retained.keys()) {
      if (!ids.has(id)) this.retained.delete(id);
    }
  }
}

/** Use the native text history when focus is inside an editable control. */
export function documentHistoryShortcut(event: KeyboardEvent): Direction | undefined {
  if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey ||
      !(event.ctrlKey || event.metaKey)) return;
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || target.closest(
    'textarea,select,input:not([type=range]):not([type=color]):not([type=checkbox]):not([type=button])'
  ))) return;
  const key = event.key.toLowerCase();
  if (key === 'z') return event.shiftKey ? 'redo' : 'undo';
  if (key === 'y' && !event.shiftKey) return 'redo';
}
