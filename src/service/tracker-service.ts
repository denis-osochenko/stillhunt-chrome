import {
  RETRYABLE,
  TrackerError,
  isUnsent,
  toErrorInfo,
  type TrackerErrorInfo,
} from "../errors";
import { runOp, type TrackerPreview, type WriteOp } from "../backends/types";
import { trackerTitle } from "../tracker/title";
import type { StatusMode } from "../tracker/types";
import {
  configKey,
  readBackendConfig,
  writeBackendConfig,
  type BackendConfig,
} from "./backend-config";
import { WriteQueue } from "./queue";
import type { BackendHandle, TrackerServiceDeps } from "./types";
import { readSnapshot, writeSnapshot, type TrackerSnapshot } from "./snapshot";

export type WriteOutcome =
  | { status: "done"; result: unknown }
  | { status: "failed"; error: TrackerErrorInfo }
  | { status: "queued"; error: TrackerErrorInfo };

export type CreateParams = {
  type: "google-sheets";
  statusMode: StatusMode;
  title?: string;
  discardPending?: boolean;
  /** Drive folder picked by the user; the new file is moved there, best effort. */
  folderId?: string;
};

export type CreateResult = {
  snapshot: TrackerSnapshot;
  folderMoveFailed: boolean;
};

export type OpenParams = {
  type: "google-sheets";
  fileId: string;
  name: string;
  discardPending?: boolean;
};

const NOT_CONFIGURED: TrackerErrorInfo = {
  code: "NotConfigured",
  message: "No tracker is connected yet.",
};
const DISCARDED: TrackerErrorInfo = {
  code: "Conflict",
  message: "The change was discarded before it was saved.",
};
const SWITCHED: TrackerErrorInfo = {
  code: "Conflict",
  message: "The tracker was changed before this edit could be saved.",
};
/** A retryable failure drops its entry after this many attempts or this age. */
const MAX_ATTEMPTS = 20;
const MAX_ENTRY_AGE_MS = 7 * 24 * 60 * 60 * 1000;
// Defensive: every persisted entry gets an outcome from the drain that sees it.
const STILL_QUEUED: TrackerErrorInfo = {
  code: "Unknown",
  message: "The write is still queued.",
};

/**
 * HLD §7. The one owner of tracker state, living in the worker. Loads and queue
 * drains run one at a time on a single promise chain.
 */
export class TrackerService {
  private readonly deps: TrackerServiceDeps;
  private readonly queue: WriteQueue;
  private chain: Promise<unknown> = Promise.resolve();
  /** The load running or queued; later callers share it (see load). */
  private inflight:
    { promise: Promise<TrackerSnapshot>; maxAgeMs: number } | undefined;
  /**
   * Outcome of each entry run by this instance, keyed by entry id, until its
   * caller takes it. Entries left by an earlier worker have no caller; the
   * worker is short-lived, so those few records are simply dropped with it.
   */
  private readonly outcomes = new Map<string, WriteOutcome>();

  constructor(deps: TrackerServiceDeps) {
    this.deps = deps;
    this.queue = new WriteQueue({ now: deps.now });
  }

  /**
   * Callers share the load that is running or queued. With `maxAgeMs > 0` a
   * fresh, error-free stored snapshot of the current tracker is returned
   * without a fetch (queue empty). A `maxAgeMs: 0` caller never joins a load
   * that may still resolve from cache; it queues its own fetch, which later
   * callers then share.
   */
  load(opts?: { maxAgeMs?: number }): Promise<TrackerSnapshot> {
    const maxAgeMs = opts?.maxAgeMs ?? 0;
    const shared = this.inflight;
    if (shared && (maxAgeMs > 0 || shared.maxAgeMs === 0))
      return shared.promise;
    const promise: Promise<TrackerSnapshot> = this.serial(async () => {
      const handle = await this.deps.backends.current();
      if (maxAgeMs > 0 && handle !== null) {
        const hit = await this.fresh(handle, maxAgeMs);
        if (hit) return hit;
      }
      return this.loadNow(handle);
    }).finally(() => {
      if (this.inflight?.promise === promise) this.inflight = undefined;
    });
    this.inflight = { promise, maxAgeMs };
    return promise;
  }

  /** The stored snapshot when it can stand in for a fetch; null otherwise. */
  private async fresh(
    handle: BackendHandle,
    maxAgeMs: number,
  ): Promise<TrackerSnapshot | null> {
    const snap = await readSnapshot();
    if (
      snap === null ||
      snap.stale ||
      snap.error !== undefined ||
      snap.loadedAt === null ||
      snap.backend !== handle.kind ||
      snap.source?.id !== handle.source?.id ||
      snap.pendingWrites !== 0 ||
      (await this.queue.length()) !== 0
    )
      return null;
    const age = this.deps.now() - snap.loadedAt;
    return age >= 0 && age < maxAgeMs ? snap : null;
  }

  /** What opening the file as a tracker would add; reads only. */
  inspect(params: { fileId: string }): Promise<TrackerPreview> {
    return this.deps.backends.inspect(params.fileId);
  }

  /** Forgets the tracker: empties the queue, removes the config, stores the empty snapshot. */
  disconnect(): Promise<TrackerSnapshot> {
    this.inflight = undefined; // later loads must see this change
    return this.serial(async () => {
      await this.queue.clear();
      await writeBackendConfig(null);
      this.deps.backends.invalidate();
      return this.loadNow(null);
    });
  }

  /** Drains every persisted entry, including ones left by an earlier worker. */
  retry(): Promise<void> {
    return this.serial(async () => {
      await this.drain();
    });
  }

  /** Empties the persisted queue (D9). */
  discardPending(): Promise<void> {
    this.inflight = undefined; // later loads must see this change
    return this.serial(async () => {
      await this.queue.clear();
      await this.loadNow(await this.deps.backends.current()); // pendingWrites -> 0
    });
  }

  /**
   * D9: refuse with PendingWrites unless the caller chose to discard them.
   * Returns whether there is something to discard; the caller clears the queue
   * only once the switch can no longer fail (see create and open).
   */
  private async guardPending(discard: boolean | undefined): Promise<boolean> {
    if ((await this.queue.length()) === 0) return false;
    if (!discard)
      throw new TrackerError(
        "PendingWrites",
        "Some changes have not been saved to the current tracker yet.",
      );
    return true;
  }

  /** Creates a tracker, stores it as the backend and loads it. */
  create(params: CreateParams): Promise<CreateResult> {
    this.inflight = undefined; // later loads must see this change
    return this.serial(async () => {
      const discard = await this.guardPending(params.discardPending);
      const config = await this.deps.backends.create({
        title: params.title ?? trackerTitle(new Date(this.deps.now())),
        statusMode: params.statusMode,
      });
      if (discard) await this.queue.clear(); // a failed create keeps the old writes
      // Stored before anything else can fail: the spreadsheet exists now.
      await writeBackendConfig(config);
      await this.queue.clearDropped(); // a count about the previous tracker
      let folderMoveFailed = false;
      if (params.folderId !== undefined) {
        try {
          await this.deps.backends.moveToFolder(config, params.folderId);
        } catch (e) {
          console.warn("Could not move the tracker into the folder", e);
          folderMoveFailed = true;
        }
      }
      const handle = this.deps.backends.forConfig(config);
      await this.formatQuietly(handle);
      return { snapshot: await this.loadNow(handle), folderMoveFailed };
    });
  }

  /**
   * Connects an existing Sheet: ensure its schema, store the config, format,
   * load.
   */
  open(params: OpenParams): Promise<TrackerSnapshot> {
    this.inflight = undefined; // later loads must see this change
    return this.serial(async () => {
      const config: BackendConfig = {
        type: "google-sheets",
        sheetId: params.fileId,
        sheetName: params.name,
      };
      const handle = this.deps.backends.forConfig(config);
      const discard = await this.guardPending(params.discardPending);
      await handle.backend.ensureSchema();
      if (discard) await this.queue.clear(); // a failed open keeps the old writes
      // Stored only now: a failed open leaves the current tracker untouched.
      await writeBackendConfig(config);
      await this.queue.clearDropped(); // a count about the previous tracker
      await this.formatQuietly(handle);
      return this.loadNow(handle);
    });
  }

  /** Formatting is cosmetic; load's format-on-load retries a failure. */
  private async formatQuietly(handle: BackendHandle): Promise<void> {
    try {
      await handle.backend.ensureFormatting();
    } catch (e) {
      console.warn("Could not update the tracker formatting", e);
    }
  }

  async write(op: WriteOp): Promise<WriteOutcome> {
    if ((await this.deps.backends.current()) === null)
      return { status: "failed", error: NOT_CONFIGURED };
    // Stamped with the tracker it was made for, so a switch cannot redirect it.
    const target = configKey(await readBackendConfig());
    const entry = await this.queue.push(op, target); // persisted before any attempt
    try {
      return await this.serial(async () => {
        // A disconnect may have run between the check above and the push.
        if ((await this.deps.backends.current()) === null) {
          await this.queue.remove(entry.id);
          return { status: "failed", error: NOT_CONFIGURED } as WriteOutcome;
        }
        // An earlier drain may already have run (or held back) this entry.
        if (!this.outcomes.has(entry.id)) await this.drain();
        const outcome = this.outcomes.get(entry.id);
        if (outcome) return outcome;
        const stillThere = (await this.queue.load()).some(
          (e) => e.id === entry.id,
        );
        return {
          status: stillThere ? "queued" : "failed",
          error: stillThere ? STILL_QUEUED : DISCARDED,
        } as WriteOutcome;
      });
    } finally {
      this.outcomes.delete(entry.id);
    }
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private settle(id: string, outcome: WriteOutcome): void {
    this.outcomes.set(id, outcome);
  }

  /**
   * Runs persisted entries in order. Stops at the first retryable failure: that
   * entry stays (attempts bumped) and it and every later entry report `queued`.
   * Reloads the snapshot once afterwards if there was anything to run.
   */
  private async drain(): Promise<void> {
    const entries = await this.queue.load();
    if (entries.length === 0) return;
    const handle = await this.deps.backends.current();
    if (handle === null) {
      for (const e of entries)
        this.settle(e.id, { status: "queued", error: NOT_CONFIGURED });
      await this.loadNow(null);
      return;
    }
    const current = configKey(await readBackendConfig());
    let blocked: TrackerErrorInfo | undefined;
    for (const e of entries) {
      // Conflict (not NotConfigured): a tracker exists, this edit was meant for another.
      if (
        e.target !== undefined &&
        current !== undefined &&
        e.target !== current
      ) {
        await this.queue.remove(e.id);
        this.settle(e.id, { status: "failed", error: SWITCHED });
        continue;
      }
      if (blocked) {
        this.settle(e.id, { status: "queued", error: blocked });
        continue;
      }
      try {
        const result = await runOp(handle.backend, e.op);
        await this.queue.remove(e.id);
        // HLD §6.1: new labels need colour rules; a failure here is not the write's.
        if (e.op.type === "addLabels") await this.formatQuietly(handle);
        this.settle(e.id, { status: "done", result: result ?? null });
      } catch (err) {
        const error = toErrorInfo(err);
        const retryable = RETRYABLE.has(error.code);
        const exhausted =
          // A try that sent no request (signed out, offline) is not an attempt.
          (e.attempts >= MAX_ATTEMPTS && !isUnsent(err)) ||
          this.deps.now() - e.createdAt > MAX_ENTRY_AGE_MS;
        if (retryable && !exhausted) {
          if (!isUnsent(err)) await this.queue.bump(e.id);
          blocked = error;
          this.settle(e.id, { status: "queued", error });
        } else {
          // Counted when a retryable failure ends at the cap; the snapshot reports it.
          if (retryable) await this.queue.drop(e.id);
          else await this.queue.remove(e.id);
          this.settle(e.id, { status: "failed", error });
        }
      }
    }
    await this.loadNow(handle);
  }

  private async loadNow(
    handle: BackendHandle | null,
  ): Promise<TrackerSnapshot> {
    const pendingWrites = await this.queue.length();
    const droppedWrites = await this.queue.dropped();
    let snapshot: TrackerSnapshot; // built without undefined-valued keys (JSON-safe)
    if (handle === null) {
      snapshot = {
        backend: null,
        source: null,
        schema: null,
        rows: [],
        unknownLabels: [],
        readOnly: false,
        loadedAt: null,
        stale: false,
        error: NOT_CONFIGURED,
        pendingWrites,
        droppedWrites,
      };
    } else {
      try {
        const { schema, rows, unknownLabels, readOnly } =
          await handle.backend.load();
        snapshot = {
          backend: handle.kind,
          source: handle.source,
          schema,
          rows,
          unknownLabels,
          readOnly: readOnly === true,
          loadedAt: this.deps.now(),
          stale: false,
          pendingWrites,
          droppedWrites,
        };
      } catch (err) {
        // Keep the last good copy, but only if it is of the same tracker.
        const prev = await readSnapshot();
        const keep =
          prev !== null &&
          prev.backend === handle.kind &&
          prev.source?.id === handle.source?.id;
        snapshot = {
          backend: handle.kind,
          source: keep ? prev.source : handle.source,
          schema: keep ? prev.schema : null,
          rows: keep ? prev.rows : [],
          unknownLabels: keep ? prev.unknownLabels : [],
          readOnly: keep && prev.readOnly === true,
          loadedAt: keep ? prev.loadedAt : null,
          stale: true,
          error: toErrorInfo(err),
          pendingWrites,
          droppedWrites,
        };
      }
    }
    await writeSnapshot(snapshot);
    return snapshot;
  }
}
