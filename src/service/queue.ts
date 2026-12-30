import type { WriteOp } from "@/backends/types";
import { STORAGE_KEYS, readKey, writeKey } from "@/platform/storage";
import { givenName, type DetailAttempt } from "@/tracker/details";
import { fold } from "@/tracker/keys";
import { readdressed } from "./detail-writes";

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
  /** my-details HLD §6.3: the entry that gives the name this detail change addresses. */
  needs?: string;
  /** my-details HLD §6.2: the removal this `restore` undoes. `found`: the op has what the removal took; otherwise that is looked up when its turn comes. */
  undoes?: { id: string; found: boolean };
}

/** The last waiting change of the same tracker that gives a row the name `op` addresses. */
function neededBy(
  op: WriteOp,
  target: string | undefined,
  entries: readonly QueueEntry[],
): string | undefined {
  if (op.type !== "changeDetail" || op.change.kind === "add") return undefined;
  const name = fold(op.change.name);
  return entries.findLast(
    (e) =>
      e.target === target &&
      e.op.type === "changeDetail" &&
      fold(givenName(e.op.change)) === name,
  )?.id;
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

  /**
   * `id`: made by the caller, so that it can name the entry before it is answered. `needs`: the entry
   * this one builds on, if it still waits; without it the queue looks for one itself.
   */
  push(
    op: WriteOp,
    target?: string,
    given: {
      id?: string | undefined;
      needs?: string | undefined;
      undoes?: QueueEntry["undoes"];
    } = {},
  ): Promise<QueueEntry> {
    const { id = crypto.randomUUID() } = given;
    return this.update((entries) => {
      const needs = entries.some((e) => e.id === given.needs)
        ? given.needs
        : neededBy(op, target, entries);
      const entry: QueueEntry = {
        id,
        op,
        createdAt: this.now(),
        attempts: 0,
        ...(target !== undefined ? { target } : {}),
        ...(needs !== undefined ? { needs } : {}),
        ...(given.undoes !== undefined ? { undoes: given.undoes } : {}),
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
  async drop(id: string, kept?: string): Promise<QueueEntry[]> {
    const ended = await this.end(id, kept);
    const run = this.lock.then(async () =>
      writeKey("local", STORAGE_KEYS.dropped, (await this.readDropped()) + 1),
    );
    this.lock = run.catch(() => undefined);
    await run;
    return ended;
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

  /**
   * Removes `id`, which ends unwritten. The changes that build on it go on under `kept`, the name its
   * row still has; without one they end too, with those that build on them, and are returned.
   * One storage write, so a worker that stops never leaves them without the entry they need.
   */
  end(id: string, kept?: string): Promise<QueueEntry[]> {
    return this.update((entries) => {
      if (kept !== undefined)
        return {
          entries: entries.flatMap((e) => {
            if (e.id === id) return [];
            if (e.needs !== id) return [e];
            const next = { ...e, op: readdressed(e.op, kept) };
            delete next.needs;
            return [next];
          }),
          value: [],
        };
      const gone = new Set([id]);
      const value = entries.filter((e) => {
        if (e.needs === undefined || !gone.has(e.needs)) return false;
        gone.add(e.id);
        return true;
      });
      return { entries: entries.filter((e) => !gone.has(e.id)), value };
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
