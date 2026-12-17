import {
  RETRYABLE,
  TrackerError,
  isUnsent,
  toErrorInfo,
  type TrackerErrorInfo,
} from "../errors";
import { runOp, type TrackerPreview, type WriteOp } from "../backends/types";
import { trackerTitle } from "../tracker/title";
import {
  configKey,
  readBackendConfig,
  writeBackendConfig,
  type BackendConfig,
} from "./backend-config";
import {
  READ_ONLY_ERROR,
  clearAccess,
  failQueued,
  demoteIfViewOnly,
  readAccess,
  requireTracker,
  writeAccess,
  type Access,
} from "./access";
import {
  DISCARDED,
  MAX_ATTEMPTS,
  MAX_ENTRY_AGE_MS,
  NOT_CONFIGURED,
  STILL_QUEUED,
  SWITCHED,
  type CreateParams,
  type CreateResult,
  type OpenParams,
  type WriteOutcome,
} from "./outcomes";

export type { CreateParams, CreateResult, OpenParams, WriteOutcome };
import { WriteQueue } from "./queue";
import type { BackendHandle, TrackerServiceDeps } from "./types";
import {
  emptySnapshot,
  readSnapshot,
  staleSnapshot,
  writeSnapshot,
  type TrackerSnapshot,
} from "./snapshot";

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
      const handle = await this.handle();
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

  /** add-page HLD §4: the stored access of the current tracker. */
  private async access(): Promise<Access> {
    return readAccess(configKey(await readBackendConfig()));
  }

  /** The current tracker's handle, built for the stored access (read-only: no formatting, no sort). */
  private async handle(): Promise<BackendHandle | null> {
    const readOnly = (await this.access()) === "read-only";
    return this.deps.backends.current(readOnly ? { readOnly } : undefined);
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
      await clearAccess();
      this.deps.backends.invalidate();
      return this.loadNow(null);
    });
  }

  /** Drains every persisted entry, including ones left by an earlier worker. */
  retry(): Promise<void> {
    return this.serial(() => this.drain());
  }

  /** Empties the persisted queue (D9). */
  discardPending(): Promise<void> {
    this.inflight = undefined; // later loads must see this change
    return this.serial(async () => {
      await this.queue.clear();
      await this.loadNow(await this.handle()); // pendingWrites -> 0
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
      await writeAccess(configKey(config) ?? "", "edit", this.deps.now());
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
   * Connects an existing Sheet. add-page HLD §4.2: asks Drive first. Editable:
   * ensure its schema, store the config, format, load. View-only: read it as
   * it is (it must already be a tracker), write nothing, store `read-only`.
   */
  open(params: OpenParams): Promise<TrackerSnapshot> {
    this.inflight = undefined; // later loads must see this change
    return this.serial(async () => {
      const config: BackendConfig = {
        type: "google-sheets",
        sheetId: params.fileId,
        sheetName: params.name,
      };
      const discard = await this.guardPending(params.discardPending);
      const target = configKey(config) ?? "";
      const editable = await this.deps.backends.canEdit(params.fileId);
      const handle = this.deps.backends.forConfig(
        config,
        editable ? undefined : { readOnly: true },
      );
      if (editable) await handle.backend.ensureSchema();
      else await requireTracker(handle, params.name); // read again by loadNow: accepted cost
      if (discard) await this.queue.clear(); // a failed open keeps the old writes
      // Stored only now: a failed open leaves the current tracker untouched.
      const access = editable ? "edit" : "read-only";
      await writeAccess(target, access, this.deps.now()); // before the config: a crash between the two leaves the old tracker reading as `edit`, which the Forbidden check corrects
      await writeBackendConfig(config);
      await this.queue.clearDropped(); // a count about the previous tracker
      if (editable) await this.formatQuietly(handle);
      return this.loadNow(handle);
    });
  }

  /**
   * add-page HLD §4.2: the user's Reconnect or Switch. Re-checks access,
   * stores it and reloads; editable runs the formatting pass first. A failing
   * check leaves the access as it was and rethrows.
   */
  reconnect(): Promise<TrackerSnapshot> {
    this.inflight = undefined;
    return this.serial(async () => {
      const config = await readBackendConfig();
      if (config === null || config.sheetId === undefined)
        throw new TrackerError(NOT_CONFIGURED.code, NOT_CONFIGURED.message);
      const editable = await this.deps.backends.canEdit(config.sheetId);
      await writeAccess(
        configKey(config) ?? "",
        editable ? "edit" : "read-only",
        this.deps.now(),
      );
      this.deps.backends.invalidate();
      const handle = await this.handle();
      if (editable && handle !== null) await this.formatQuietly(handle);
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
    if ((await this.handle()) === null)
      return { status: "failed", error: NOT_CONFIGURED };
    // add-page HLD §4.3: nothing is queued for a view-only tracker.
    if ((await this.access()) === "read-only")
      return { status: "failed", error: READ_ONLY_ERROR };
    // Stamped with the tracker it was made for, so a switch cannot redirect it.
    const target = configKey(await readBackendConfig());
    const entry = await this.queue.push(op, target); // persisted before any attempt
    try {
      return await this.serial(async () => {
        // A disconnect may have run between the check above and the push.
        if ((await this.handle()) === null) {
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
    let handle = await this.handle();
    if (handle === null) {
      for (const e of entries)
        this.settle(e.id, { status: "queued", error: NOT_CONFIGURED });
      await this.loadNow(null);
      return;
    }
    const current = configKey(await readBackendConfig());
    let blocked: TrackerErrorInfo | undefined;
    let readOnly = (await this.access()) === "read-only";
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
      if (readOnly) {
        await this.queue.remove(e.id);
        this.settle(e.id, { status: "failed", error: READ_ONLY_ERROR });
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
        let error = toErrorInfo(err);
        // add-page HLD §4.2: a refused write may mean the file became view-only.
        if (
          error.code === "Forbidden" &&
          handle.source !== null &&
          (await demoteIfViewOnly(
            (id) => this.deps.backends.canEdit(id),
            current ?? "",
            handle.source.id,
            this.deps.now(),
          ))
        ) {
          readOnly = true;
          error = READ_ONLY_ERROR;
        }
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
    if (readOnly) handle = (await this.handle()) ?? handle;
    await this.loadNow(handle);
  }

  private async loadNow(
    handle: BackendHandle | null,
  ): Promise<TrackerSnapshot> {
    const pendingWrites = await this.queue.length();
    const droppedWrites = await this.queue.dropped();
    const access = handle === null ? "edit" : await this.access();
    let snapshot: TrackerSnapshot; // built without undefined-valued keys (JSON-safe)
    const counts = { pendingWrites, droppedWrites };
    if (handle === null) {
      snapshot = emptySnapshot(NOT_CONFIGURED, counts);
    } else {
      try {
        const { schema, rows, unknownLabels, cosmeticRefused } =
          await handle.backend.load();
        // add-page HLD §4.2: a refused cosmetic write may mean view-only.
        const flipped =
          cosmeticRefused === true &&
          access === "edit" &&
          handle.source !== null &&
          (await demoteIfViewOnly(
            (id) => this.deps.backends.canEdit(id),
            configKey(await readBackendConfig()) ?? "",
            handle.source.id,
            this.deps.now(),
          ));
        if (flipped) {
          await failQueued(this.queue, (id, o) => this.settle(id, o));
          counts.pendingWrites = 0;
        }
        snapshot = {
          backend: handle.kind,
          source: handle.source,
          schema,
          rows,
          unknownLabels,
          readOnly: flipped || access === "read-only",
          loadedAt: this.deps.now(),
          stale: false,
          ...counts,
        };
      } catch (err) {
        snapshot = staleSnapshot(
          handle,
          await readSnapshot(),
          access === "read-only",
          toErrorInfo(err),
          counts,
        );
      }
    }
    await writeSnapshot(snapshot);
    return snapshot;
  }
}
