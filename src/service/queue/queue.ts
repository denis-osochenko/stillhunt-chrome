import type { WriteOp } from "@/backends/types";
import { STORAGE_KEYS, readKey, writeKey } from "@/platform/storage";
import type { DetailAttempt } from "@/tracker/details";

export interface QueueEntry {
  id: string;
  op: WriteOp;
  createdAt: number;
  attempts: number;
  /** configKey() of the tracker this write was made for; optional. */
  target?: string;
  /** board HLD §8.4: the write is not being written: its try sent no request (signed out; `attempts` stayed put) or it waits behind a failed entry. A later `bump` never clears it. Absent: not held. */
  held?: true;
  /** my-details HLD §6.1: a detail change whose request went out; no answer yet, or none that said it was made. */
  tried?: DetailAttempt;
  /** my-details HLD §6.1: the value of the detail when the user removed it. */
  seen?: string;
  /** my-details HLD §6.2: the removal this `restore` undoes. `found`: the op has what the removal took; otherwise that is looked up when its turn comes. */
  undoes?: { id: string; found: boolean };
}

function isEntry(v: unknown): v is QueueEntry {
  if (typeof v !== "object" || v === null) return false;
  const e = v as {
    id?: unknown;
    op?: unknown;
    createdAt?: unknown;
    attempts?: unknown;
    held?: unknown;
  };
  return (
    typeof e.id === "string" &&
    typeof e.createdAt === "number" &&
    typeof e.attempts === "number" &&
    Number.isInteger(e.attempts) &&
    e.attempts >= 0 &&
    (e.held === undefined || e.held === true) &&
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

  /** `id`: made by the caller, so that it can name the entry before it is answered. */
  push(
    op: WriteOp,
    target?: string,
    given: {
      id?: string | undefined;
      undoes?: QueueEntry["undoes"];
      seen?: string | undefined;
    } = {},
  ): Promise<QueueEntry> {
    const { id = crypto.randomUUID() } = given;
    return this.update((entries) => {
      const entry: QueueEntry = {
        id,
        op,
        createdAt: this.now(),
        attempts: 0,
        ...(target !== undefined ? { target } : {}),
        ...(given.undoes !== undefined ? { undoes: given.undoes } : {}),
        ...(given.seen !== undefined ? { seen: given.seen } : {}),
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

  /** Ends an entry that hit its retry cap and counts it. */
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

  bump(id: string): Promise<void> {
    return this.update((entries) => ({
      entries: entries.map((e) =>
        e.id === id ? { ...e, attempts: e.attempts + 1 } : e,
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

  /** Keeps what the change found; the request goes out next. */
  attempt(id: string, tried: DetailAttempt): Promise<void> {
    return this.update((entries) => ({
      entries: entries.map((e) => (e.id === id ? { ...e, tried } : e)),
      value: undefined,
    }));
  }

  /** What the removal took out is known: the Undo with this id keeps it itself. */
  undoFinds(id: string, op: WriteOp): Promise<void> {
    return this.update((entries) => ({
      entries: entries.map((e) =>
        e.id === id && e.undoes
          ? { ...e, op, undoes: { ...e.undoes, found: true } }
          : e,
      ),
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
