import { TrackerError, toErrorInfo, type TrackerErrorInfo } from "@/errors";
import type { TrackerPreview, WriteOp } from "@/backends/types";
import { trackerTitle } from "@/tracker/title";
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
  NOT_CONFIGURED,
  STILL_QUEUED,
  type CreateParams,
  type CreateResult,
  type OpenParams,
  type WriteOutcome,
} from "./contract/outcomes";

export type { CreateParams, CreateResult, OpenParams, WriteOutcome };
import { formatQuietly, runDrain, type DrainContext } from "./drain";
import { WriteQueue, type QueueEntry } from "./queue";
import { failedStore, publishedQueue, toFailedWrite } from "./published";
import type { BackendHandle, TrackerServiceDeps } from "./types";
import {
  emptySnapshot,
  readSnapshot,
  writeSnapshot,
  type TrackerSnapshot,
} from "./contract/snapshot";
import { staleSnapshot } from "./stale-snapshot";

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
  /** Entry ids whose `write()` call still waits for an answer (board HLD §8.4). */
  private readonly waiters = new Set<string>();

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
      (snap.pending?.length ?? 0) !== 0 ||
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
      await failedStore.clear();
      await writeBackendConfig(null);
      await clearAccess();
      this.deps.backends.invalidate();
      return this.loadNow(null);
    });
  }

  /** Drains every persisted entry, including ones left by an earlier worker. */
  retry(): Promise<void> {
    return this.serial(() => runDrain(this.drainContext()));
  }

  /** Empties the persisted queue (D9). */
  discardPending(): Promise<void> {
    this.inflight = undefined; // later loads must see this change
    return this.serial(async () => {
      await this.queue.clear();
      await failedStore.clear();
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
      await failedStore.clear();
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
      await formatQuietly(handle);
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
      await failedStore.clear();
      if (editable) await formatQuietly(handle);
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
      if (editable && handle !== null) await formatQuietly(handle);
      return this.loadNow(handle);
    });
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
    this.waiters.add(entry.id);
    try {
      return await this.serial(async () => {
        // A disconnect may have run between the check above and the push.
        if ((await this.handle()) === null) {
          await this.queue.remove(entry.id);
          return { status: "failed", error: NOT_CONFIGURED } as WriteOutcome;
        }
        // An earlier drain may already have run (or held back) this entry.
        if (!this.outcomes.has(entry.id)) {
          await this.publishNow(); // board HLD §8.4: shown before the first attempt
          await runDrain(this.drainContext());
        }
        const outcome = this.outcomes.get(entry.id);
        if (outcome) return outcome;
        const stillThere = (await this.queue.load()).some(
          (e) => e.id === entry.id,
        );
        return {
          status: stillThere ? "queued" : "failed",
          error: stillThere ? STILL_QUEUED : DISCARDED,
          ...(stillThere ? { id: entry.id } : {}),
        } as WriteOutcome;
      });
    } finally {
      this.outcomes.delete(entry.id);
      this.waiters.delete(entry.id);
    }
  }

  /** board HLD §8.4: removes a waiting entry; `notFound` once it ran or was dropped. */
  cancelPending(params: { id: string }): Promise<"cancelled" | "notFound"> {
    return this.serial(async () => {
      const there = (await this.queue.load()).some((e) => e.id === params.id);
      if (!there) return "notFound";
      await this.queue.remove(params.id);
      await this.publishNow();
      return "cancelled";
    });
  }

  /** board HLD §8.4: the board has shown these failures. */
  ackFailed(params: { ids: string[] }): Promise<void> {
    return this.serial(async () => {
      await failedStore.ack(params.ids);
      await this.publishNow();
    });
  }

  /** Settles `failed`; an entry nobody waits for (answered `queued`, or left by an earlier worker) is recorded in `sh:failed`. */
  private async fail(
    entry: QueueEntry,
    error: TrackerErrorInfo,
  ): Promise<void> {
    this.settle(entry.id, { status: "failed", error });
    if (this.waiters.has(entry.id)) return;
    const w = toFailedWrite(
      entry,
      error,
      await readSnapshot(),
      this.deps.now(),
    );
    if (w) await failedStore.append(w);
  }

  /** board HLD §8.4: re-stores the snapshot with the current `pending` and `failed`. Runs on the chain. */
  private async publishNow(done: readonly QueueEntry[] = []): Promise<void> {
    const snap = await readSnapshot();
    if (snap === null) return;
    await writeSnapshot(await this.withQueue(snap, done, snap));
  }

  /** The service as `runDrain` sees it: the only way the drain reaches in. */
  private drainContext(): DrainContext {
    return {
      deps: this.deps,
      queue: this.queue,
      handle: () => this.handle(),
      access: () => this.access(),
      settle: (id, outcome) => this.settle(id, outcome),
      loadNow: (handle, done) => this.loadNow(handle, done),
      fail: (entry, error) => this.fail(entry, error),
      publishNow: (done) => this.publishNow(done),
    };
  }

  private async withQueue(
    snap: TrackerSnapshot,
    done: readonly QueueEntry[],
    prev: TrackerSnapshot | null,
  ): Promise<TrackerSnapshot> {
    const queued = await this.queue.load();
    const current = configKey(await readBackendConfig());
    return {
      ...snap,
      ...publishedQueue(snap, queued, done, current, prev),
      failed: await failedStore.read(),
    };
  }

  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  private settle(id: string, outcome: WriteOutcome): void {
    this.outcomes.set(id, outcome);
  }

  private async loadNow(
    handle: BackendHandle | null,
    done: readonly QueueEntry[] = [],
  ): Promise<TrackerSnapshot> {
    const pendingWrites = await this.queue.length();
    const droppedWrites = await this.queue.dropped();
    const access = handle === null ? "edit" : await this.access();
    let snapshot: TrackerSnapshot; // built without undefined-valued keys (JSON-safe)
    const counts = { pendingWrites, droppedWrites };
    let kept: readonly QueueEntry[] = []; // written, rows not loaded
    let prev: TrackerSnapshot | null = null; // its written marks carry over
    if (handle === null) {
      snapshot = emptySnapshot(NOT_CONFIGURED, counts);
    } else {
      try {
        const { schema, rows, unknownLabels, cosmeticRefused, mainTabId } =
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
          await failQueued(this.queue, (e) => this.fail(e, READ_ONLY_ERROR));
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
          ...(mainTabId !== undefined ? { mainTabId } : {}),
        };
      } catch (err) {
        kept = done; // rows still old: overlay stays until a load succeeds
        prev = await readSnapshot();
        snapshot = staleSnapshot(
          handle,
          prev,
          access === "read-only",
          toErrorInfo(err),
          counts,
        );
      }
    }
    snapshot = await this.withQueue(snapshot, kept, prev);
    await writeSnapshot(snapshot);
    return snapshot;
  }
}
