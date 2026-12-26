import type { WriteOp } from "@/backends/types";
import { STORAGE_KEYS, readKey, writeKey } from "@/platform/storage";

export interface QueueEntry {
  id: string;
  op: WriteOp;
  createdAt: number;
  attempts: number;
  /** configKey() of the tracker this write was made for; optional. */
  target?: string;
  /** board HLD §8.4: the write is not being written: its try sent no request (signed out; `attempts` stayed put) or it waits behind a failed entry. A later `bump` never clears it. Absent: not held. */
  held?: true;
  /** A try lost the reply to its write: the storage may have it already. */
  unconfirmed?: true;
}

function isEntry(v: unknown): v is QueueEntry {
  if (typeof v !== "object" || v === null) return false;
  const e = v as {
    id?: unknown;
    op?: unknown;
    createdAt?: unknown;
    attempts?: unknown;
    held?: unknown;
    unconfirmed?: unknown;
  };
  return (
    typeof e.id === "string" &&
    typeof e.createdAt === "number" &&
    typeof e.attempts === "number" &&
    Number.isInteger(e.attempts) &&
    e.attempts >= 0 &&
    (e.held === undefined || e.held === true) &&
    (e.unconfirmed === undefined || e.unconfirmed === true) &&
    typeof e.op === "object" &&
    e.op !== null &&
    typeof (e.op as { type?: unknown }).type === "string"
  );
}

/**
 * The write queue, persisted under sh:queue in storage.local. Every method
 * re-reads storage, so a new instance (after a worker restart) sees what an
 * earlier one stored. Updates within one instance are serialized.
 */
export class WriteQueue {
  private readonly now: () => number;
  private lock: Promise<unknown> = Promise.resolve();

  constructor(deps: { now: () => number }) {
    this.now = deps.now;
  }

  async load(): Promise<QueueEntry[]> {
    await this.lock;
    return this.read();
  }

  async length(): Promise<number> {
    return (await this.load()).length;
  }

  push(op: WriteOp, target?: string): Promise<QueueEntry> {
    return this.update((entries) => {
      const entry: QueueEntry = {
        id: crypto.randomUUID(),
        op,
        createdAt: this.now(),
        attempts: 0,
        ...(target !== undefined ? { target } : {}),
      };
      return { entries: [...entries, entry], value: entry };
    });
  }

  remove(id: string): Promise<void> {
    return this.update((entries) => ({
      entries: entries.filter((e) => e.id !== id),
      value: undefined,
    }));
  }

  /** Drops every entry (D9: the user chose to discard pending writes) and forgets the dropped count. */
  async clear(): Promise<void> {
    await this.update(() => ({ entries: [], value: undefined }));
    await this.clearDropped();
  }

  /** Writes removed at the retry cap since the queue was last cleared. */
  async dropped(): Promise<number> {
    await this.lock;
    return this.readDropped();
  }

  private async readDropped(): Promise<number> {
    const v = await readKey<unknown>("local", STORAGE_KEYS.dropped);
    return typeof v === "number" && Number.isInteger(v) && v > 0 ? v : 0;
  }

  /** Removes an entry that hit its retry cap and counts it. */
  async drop(id: string): Promise<void> {
    await this.remove(id);
    const run = this.lock.then(async () =>
      writeKey("local", STORAGE_KEYS.dropped, (await this.readDropped()) + 1),
    );
    this.lock = run.catch(() => undefined);
    await run;
  }

  async clearDropped(): Promise<void> {
    const run = this.lock.then(() =>
      writeKey("local", STORAGE_KEYS.dropped, 0),
    );
    this.lock = run.catch(() => undefined);
    await run;
  }

  bump(id: string, unconfirmed = false): Promise<void> {
    return this.update((entries) => ({
      entries: entries.map((e) =>
        e.id === id
          ? {
              ...e,
              attempts: e.attempts + 1,
              ...(unconfirmed ? { unconfirmed: true as const } : {}),
            }
          : e,
      ),
      value: undefined,
    }));
  }

  /** board HLD §8.4: marks an entry whose try sent no request; `attempts` is not touched. */
  hold(id: string): Promise<void> {
    return this.update((entries) => ({
      entries: entries.map((e) => (e.id === id ? { ...e, held: true } : e)),
      value: undefined,
    }));
  }

  private async read(): Promise<QueueEntry[]> {
    const v = await readKey<unknown>("local", STORAGE_KEYS.queue);
    return Array.isArray(v) ? v.filter(isEntry) : [];
  }

  private update<T>(
    fn: (entries: QueueEntry[]) => { entries: QueueEntry[]; value: T },
  ): Promise<T> {
    const run = this.lock.then(async () => {
      const { entries, value } = fn(await this.read());
      await writeKey("local", STORAGE_KEYS.queue, entries);
      return value;
    });
    this.lock = run.catch(() => undefined);
    return run;
  }
}
