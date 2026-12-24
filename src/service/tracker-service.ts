import { toErrorInfo, type TrackerErrorInfo } from "@/errors";
import {
  runOp,
  type BackendType,
  type TrackerPreview,
  type WriteOp,
} from "@/backends/types";
import { configKey } from "./backend-config";
import {
  READ_ONLY_ERROR,
  failQueued,
  demoteIfViewOnly,
  type Access,
} from "./access";
import { TrackerConnection } from "./connection";
import {
  DISCARDED,
  NOT_CONFIGURED,
  STILL_QUEUED,
  SWITCHED,
  type CreateParams,
  type CreateResult,
  type OpenParams,
  type WriteOutcome,
} from "./contract/outcomes";
import {
  failedSave,
  refusedByFile,
  sameFailure,
  stampOnFailure,
  storedCopy,
} from "./direct";
import { runDrain, type DrainContext } from "./drain";
import { WriteQueue, type QueueEntry } from "./queue";
import { publishedQueue, toFailedWrite } from "./published";
import { chromeStores, type ServiceStores } from "./stores";
import type { BackendHandle, TrackerServiceDeps } from "./types";
import { emptySnapshot, type TrackerSnapshot } from "./contract/snapshot";
import { freshSnapshot, staleSnapshot } from "./stale-snapshot";

/**
 * HLD §7. The one owner of tracker state, living in the worker. Loads and queue
 * drains run one at a time on a single promise chain.
 */
export class TrackerService {
  private readonly deps: TrackerServiceDeps;
  private readonly stores: ServiceStores;
  private readonly queue: WriteQueue;
  private readonly connection: TrackerConnection;
  private chain: Promise<unknown> = Promise.resolve();
  private inflight:
    // the load running or queued; later callers share it
    { promise: Promise<TrackerSnapshot>; maxAgeMs: number } | undefined;
  /** Outcome of each entry run by this instance until its caller takes it; entries of an earlier worker have no caller and are dropped with it. */
  private readonly outcomes = new Map<string, WriteOutcome>();
  /** Entry ids whose `write()` call still waits for an answer (board HLD §8.4). */
  private readonly waiters = new Set<string>();
  /** Direct writes not run yet: the last one reloads for all of them. */
  private directWaiting = 0;

  constructor(deps: TrackerServiceDeps) {
    this.deps = deps;
    this.stores = deps.stores ?? chromeStores();
    this.queue = new WriteQueue({ now: deps.now });
    this.connection = new TrackerConnection({
      backends: deps.backends,
      stores: this.stores,
      queue: this.queue,
      now: deps.now,
      serial: (fn) => this.serial(fn),
      dropInflight: () => {
        this.inflight = undefined; // later loads must see the change
      },
      handle: () => this.handle(),
      loadNow: (handle) => this.loadNow(handle),
    });
  }

  /**
   * Callers share the load that is running or queued. With `maxAgeMs > 0` a
   * fresh, error-free stored snapshot of the current tracker is returned
   * without a fetch (queue empty). A `maxAgeMs: 0` caller never joins a load
   * that may still resolve from cache; it queues its own fetch, which later
   * callers then share. A direct tracker has no age: its stored copy stands in
   * while the file is unchanged.
   */
  load(opts?: { maxAgeMs?: number }): Promise<TrackerSnapshot> {
    const maxAgeMs = opts?.maxAgeMs ?? 0;
    const shared = this.inflight;
    if (shared && (maxAgeMs > 0 || shared.maxAgeMs === 0))
      return shared.promise;
    const promise: Promise<TrackerSnapshot> = this.serial(async () => {
      const handle = await this.handle();
      if (maxAgeMs > 0 && handle?.direct) {
        const copy = await storedCopy(
          handle,
          await this.stores.snapshot.read(),
        );
        if (copy !== null) return copy;
      } else if (maxAgeMs > 0 && handle !== null) {
        const hit = freshSnapshot(
          await this.stores.snapshot.read(),
          handle,
          maxAgeMs,
          this.deps.now(),
          await this.queue.length(),
        );
        if (hit) return hit;
      }
      return this.loadNow(handle);
    }).finally(() => {
      if (this.inflight?.promise === promise) this.inflight = undefined;
    });
    this.inflight = { promise, maxAgeMs };
    return promise;
  }

  /** Excel HLD §5: re-reads a direct tracker whose file changed; leaves any other alone. */
  async check(): Promise<undefined> {
    if ((await this.handle())?.direct) await this.load({ maxAgeMs: 1 });
    return undefined;
  }

  /** add-page HLD §4: the stored access of the current tracker. */
  private async access(): Promise<Access> {
    return this.stores.access.read(configKey(await this.stores.config.read()));
  }

  /** The current tracker's handle, built for the stored access (read-only: no formatting, no sort). */
  private async handle(): Promise<BackendHandle | null> {
    const readOnly = (await this.access()) === "read-only";
    return this.deps.backends.current(readOnly ? { readOnly } : undefined);
  }

  /** What opening the file as a tracker would add; reads only. */
  inspect(params: {
    type: BackendType;
    fileId: string;
  }): Promise<TrackerPreview> {
    return this.deps.backends.inspect(params.type, params.fileId);
  }

  disconnect(): Promise<TrackerSnapshot> {
    return this.connection.disconnect();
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
      await this.stores.failed.clear();
      await this.loadNow(await this.handle()); // pendingWrites -> 0
    });
  }

  create(params: CreateParams): Promise<CreateResult> {
    return this.connection.create(params);
  }

  open(params: OpenParams): Promise<TrackerSnapshot> {
    return this.connection.open(params);
  }

  reconnect(): Promise<TrackerSnapshot> {
    return this.connection.reconnect();
  }

  /** Excel HLD §5: saved now, in call order, or failed; never queued. */
  private writeDirect(
    op: WriteOp,
    target: string | undefined,
  ): Promise<WriteOutcome> {
    this.directWaiting++;
    return this.serial(async (): Promise<WriteOutcome> => {
      this.directWaiting--;
      const handle = await this.handle();
      if (handle === null) return { status: "failed", error: NOT_CONFIGURED };
      if (configKey(handle.config) !== target)
        return { status: "failed", error: SWITCHED };
      let outcome: WriteOutcome;
      try {
        const result = await runOp(handle.backend, op);
        outcome = { status: "done", result: result ?? null };
      } catch (e) {
        outcome = { status: "failed", error: toErrorInfo(e) };
      }
      if (outcome.status === "failed" && refusedByFile(outcome.error))
        await this.publishRefusal(handle, outcome.error);
      else if (outcome.status === "failed" || this.directWaiting === 0)
        await this.loadNow(handle);
      return outcome;
    });
  }

  /**
   * The file is the problem: says so until a later read, over the rows the file
   * holds now. The stored copy may lack them: earlier changes of a quick run are
   * saved without a reload, and another program may have saved too.
   */
  private async publishRefusal(
    handle: BackendHandle,
    error: TrackerErrorInfo,
  ): Promise<void> {
    let copy = await storedCopy(handle, await this.stores.snapshot.read());
    if (copy === null) {
      copy = await this.loadNow(handle);
      if (copy.stale) return; // not readable either: that is published, and tried again
    }
    await this.stores.snapshot.write(failedSave(handle, copy, error));
  }

  async write(op: WriteOp): Promise<WriteOutcome> {
    const now = await this.handle();
    if (now === null) return { status: "failed", error: NOT_CONFIGURED };
    if (now.direct) return this.writeDirect(op, configKey(now.config));
    // add-page HLD §4.3: nothing is queued for a view-only tracker.
    if ((await this.access()) === "read-only")
      return { status: "failed", error: READ_ONLY_ERROR };
    // Stamped with the tracker it was made for, so a switch cannot redirect it.
    const target = configKey(await this.stores.config.read());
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
      await this.stores.failed.ack(params.ids);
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
      await this.stores.snapshot.read(),
      this.deps.now(),
    );
    if (w) await this.stores.failed.append(w);
  }

  /** board HLD §8.4: re-stores the snapshot with the current `pending` and `failed`. Runs on the chain. */
  private async publishNow(done: readonly QueueEntry[] = []): Promise<void> {
    const snap = await this.stores.snapshot.read();
    if (snap === null) return;
    await this.stores.snapshot.write(await this.withQueue(snap, done, snap));
  }

  /** The service as `runDrain` sees it: the only way the drain reaches in. */
  private drainContext(): DrainContext {
    return {
      deps: this.deps,
      stores: this.stores,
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
    const current = configKey(await this.stores.config.read());
    return {
      ...snap,
      ...publishedQueue(snap, queued, done, current, prev),
      failed: await this.stores.failed.read(),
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
        const {
          schema,
          rows,
          unknownLabels,
          writeRefused,
          mainTabId,
          fileStamp,
        } = await handle.backend.load();
        // add-page HLD §4.2: a refused cosmetic write may mean view-only.
        const flipped =
          writeRefused === true &&
          access === "edit" &&
          (await demoteIfViewOnly(
            () => this.deps.backends.canEdit(handle.config),
            () =>
              this.stores.access.write(
                configKey(handle.config) ?? "",
                "read-only",
                this.deps.now(),
              ),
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
          ...(fileStamp !== undefined ? { fileStamp } : {}),
        };
      } catch (err) {
        kept = done; // rows still old: overlay stays until a load succeeds
        prev = await this.stores.snapshot.read();
        snapshot = staleSnapshot(
          handle,
          prev,
          access === "read-only",
          toErrorInfo(err),
          counts,
        );
        if (handle.direct) {
          // Tried again every second while the file is locked: published once.
          if (sameFailure(prev, snapshot)) return prev ?? snapshot;
          Object.assign(snapshot, stampOnFailure(err));
        }
      }
    }
    snapshot = await this.withQueue(snapshot, kept, prev);
    await this.stores.snapshot.write(snapshot);
    return snapshot;
  }
}
