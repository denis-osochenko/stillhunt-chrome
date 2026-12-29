import type { WriteOp } from "@/backends/types";
import { isDetailOp, type DetailOp } from "@/backends/ops/detail-ops";
import { STORAGE_KEYS, readKey, writeKey } from "@/platform/storage";
import { afterRefusal } from "./detail-followers";

export interface QueueEntry {
  id: string;
  op: WriteOp;
  createdAt: number;
  attempts: number;
  /** configKey() of the tracker this write was made for; optional. */
  target?: string;
  /** board HLD §8.4: the write is not being written: its try sent no request (signed out; `attempts` stayed put) or it waits behind a failed entry. A later `bump` never clears it. Absent: not held. */
  held?: true;
  /** my-details HLD D6: a try of this change to My details got as far as sending its write. */
  started?: true;
  /** For a new name: how many rows had the old one before that try. */
  copies?: number;
}

function isEntry(v: unknown): v is QueueEntry {
  if (typeof v !== "object" || v === null) return false;
  const e = v as {
    id?: unknown;
    op?: unknown;
    createdAt?: unknown;
    attempts?: unknown;
    held?: unknown;
    started?: unknown;
    copies?: unknown;
  };
  return (
    typeof e.id === "string" &&
    typeof e.createdAt === "number" &&
    typeof e.attempts === "number" &&
    Number.isInteger(e.attempts) &&
    e.attempts >= 0 &&
    (e.held === undefined || e.held === true) &&
    (e.started === undefined || e.started === true) &&
    (e.copies === undefined || typeof e.copies === "number") &&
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

  /** my-details HLD D6: marks an entry whose write is about to be sent. */
  start(id: string, copies?: number): Promise<void> {
    return this.update((entries) => ({
      entries: entries.map((e) =>
        e.id === id
          ? { ...e, started: true, ...(copies === undefined ? {} : { copies }) }
          : e,
      ),
      value: undefined,
    }));
  }

  /**
   * my-details HLD §5: a change to My details was refused. In one update, so a
   * worker that stops here leaves no follower behind: the entry's followers are
   * dropped, or go to the detail under its old name. Returns both kinds.
   */
  refuse(
    { id, target }: QueueEntry,
    op: DetailOp,
  ): Promise<{ dropped: QueueEntry[]; changed: QueueEntry[] }> {
    return this.update((entries) => {
      const from = entries.findIndex((e) => e.id === id) + 1;
      const later = entries
        .slice(from)
        .filter((e) => isDetailOp(e.op) && e.target === target);
      const fates = afterRefusal(
        op,
        later.map((e) => e.op as DetailOp),
      );
      const dropped = later.filter((_, i) => fates[i] === "drop");
      const changed = later.flatMap((e, i) => {
        const fate = fates[i];
        return typeof fate === "object" ? [{ ...e, op: fate }] : [];
      });
      return {
        entries: entries.flatMap((e) =>
          dropped.includes(e) ? [] : (changed.find((c) => c.id === e.id) ?? e),
        ),
        value: { dropped, changed },
      };
    });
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
