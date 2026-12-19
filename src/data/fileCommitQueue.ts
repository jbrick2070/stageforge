/**
 * Serialized, abortable commits to File System Access handles (QA D1/Q3).
 *
 * The queue lives outside any dialog. Commits to the same file run strictly one after another (identity or
 * `isSameEntry`), so a slow older writer can never close after a newer one. Before the writer opens, after it
 * is acquired and after the bytes are written, `shouldAbort` is re-evaluated; an abort discards the swap file
 * instead of closing it, so a stale request never reaches the disk.
 */
export interface CommitWritable {
  write(data: Uint8Array | Blob | string): Promise<void>;
  close(): Promise<void>;
  abort?(reason?: unknown): Promise<void>;
}

export interface CommitFileHandle {
  readonly name?: string;
  createWritable(): Promise<CommitWritable>;
  isSameEntry?(other: unknown): Promise<boolean>;
}

export type FileCommitOutcome = 'committed' | 'aborted';

export interface FileCommitQueue {
  commit(
    handle: CommitFileHandle,
    data: Uint8Array | Blob | string,
    shouldAbort: () => boolean,
  ): Promise<FileCommitOutcome>;
  /** Number of commits still queued or running (for diagnostics and tests). */
  readonly pending: number;
}

interface Lane {
  readonly handle: CommitFileHandle;
  tail: Promise<void>;
  pending: number;
}

async function abortQuietly(writable: CommitWritable | undefined): Promise<void> {
  try {
    await writable?.abort?.();
  } catch {
    // The swap file is discarded by the browser if abort itself fails.
  }
}

async function sameEntry(a: CommitFileHandle, b: CommitFileHandle): Promise<boolean> {
  if (a === b) return true;
  try {
    return Boolean(await a.isSameEntry?.(b));
  } catch {
    return false;
  }
}

export function createFileCommitQueue(): FileCommitQueue {
  const lanes: Lane[] = [];
  let pendingTotal = 0;

  /**
   * Finds or creates the lane for a file and registers the caller on it (`pending` is bumped synchronously on return).
   * A lane matched through async `isSameEntry` may have drained and been removed while we awaited; joining it would
   * run this commit beside a newer lane for the same file, so the search restarts instead.
   */
  async function laneFor(handle: CommitFileHandle): Promise<Lane> {
    for (;;) {
      const seen = new Set<Lane>();
      let restart = false;
      for (;;) {
        const next = lanes.find(lane => !seen.has(lane));
        if (!next) break;
        seen.add(next);
        if (await sameEntry(handle, next.handle)) {
          if (lanes.includes(next)) {
            next.pending += 1;
            return next;
          }
          restart = true;
          break;
        }
      }
      if (restart) continue;
      // No await between the final lookup and the insertion, so concurrent callers cannot create twin lanes.
      const lane: Lane = { handle, tail: Promise.resolve(), pending: 1 };
      lanes.push(lane);
      return lane;
    }
  }

  async function perform(
    handle: CommitFileHandle,
    data: Uint8Array | Blob | string,
    shouldAbort: () => boolean,
  ): Promise<FileCommitOutcome> {
    if (shouldAbort()) return 'aborted';
    let writable: CommitWritable | undefined;
    try {
      writable = await handle.createWritable();
      if (shouldAbort()) {
        await abortQuietly(writable);
        return 'aborted';
      }
      await writable.write(data);
      if (shouldAbort()) {
        await abortQuietly(writable);
        return 'aborted';
      }
      await writable.close();
      return 'committed';
    } catch (error) {
      await abortQuietly(writable);
      throw error;
    }
  }

  return {
    get pending() {
      return pendingTotal;
    },
    async commit(handle, data, shouldAbort) {
      pendingTotal += 1;
      let lane: Lane | undefined;
      try {
        lane = await laneFor(handle);
        const run = lane.tail.then(() => perform(handle, data, shouldAbort));
        lane.tail = run.then(() => undefined, () => undefined);
        return await run;
      } finally {
        pendingTotal -= 1;
        if (lane) {
          lane.pending -= 1;
          if (lane.pending === 0) {
            const index = lanes.indexOf(lane);
            if (index >= 0) lanes.splice(index, 1);
          }
        }
      }
    },
  };
}
