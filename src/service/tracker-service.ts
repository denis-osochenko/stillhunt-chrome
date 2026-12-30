import { toErrorInfo, type TrackerErrorInfo } from "@/errors";
import type { BackendType, TrackerPreview, WriteOp } from "@/backends/types";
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
  NOTHING_TO_UNDO,
  NOT_CONFIGURED,
  SWITCHED,
  STILL_QUEUED,
  type CreateParams,
  type CreateResult,
  type OpenParams,
  type WriteOutcome,
} from "./contract/outcomes";
import { runDirect, type DirectContext } from "./direct-write";
import {
  expectedRow,
  readdressed,
  refusalOf,
  type Refusal,
} from "./queue/detail-writes";
import { runDrain, type DrainContext } from "./queue/drain";
import { WriteQueue, type QueueEntry } from "./queue/queue";
import { publishedQueue, toFailedWrite } from "./queue/published";
import { chromeStores, type ServiceStores } from "./stores";
import type { BackendHandle, TrackerServiceDeps, WriteOrigin } from "./types";
import { type Detail } from "@/tracker/details";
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
    | {
        promise: Promise<TrackerSnapshot>;
        maxAgeMs: number;
        live: boolean;
      }
    | undefined;
  /** A poll waits on the chain or runs. */
  private polling = false;
  /** Outcome of each entry run by this instance until its caller takes it; entries of an earlier worker have no caller and are dropped with it. */
  private readonly outcomes = new Map<string, WriteOutcome>();
  /** Entry ids whose `write()` call still waits for an answer (board HLD §8.4). */
  private readonly waiters = new Set<string>();
  /** Why entries of this instance ended unwritten: a change that needs one may still arrive. */
  private readonly refused = new Map<string, Refusal>();
  private arrivals: Promise<unknown> = Promise.resolve();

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
   * callers then share. `live` (the extension's own pages): a watched file is
   * read however fresh the copy, and only a load that reads it too is shared.
   */
  load(opts?: { maxAgeMs?: number; live?: boolean }): Promise<TrackerSnapshot> {
    const maxAgeMs = opts?.maxAgeMs ?? 0;
    const live = opts?.live === true;
    const shared = this.inflight;
    if (
      shared &&
      (shared.maxAgeMs === 0 || (maxAgeMs > 0 && (!live || shared.live)))
    )
      return shared.promise;
    const promise: Promise<TrackerSnapshot> = this.serial(async () => {
      const handle = await this.handle();
      const cached =
        maxAgeMs > 0 &&
        !(live && handle !== null && this.deps.backends.watched(handle.config));
      if (cached && handle !== null) {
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
    this.inflight = { promise, maxAgeMs, live };
    return promise;
  }

  /** excel LLD §10.2: reads the tracker again when its file or the access to it changed. */
  async poll(): Promise<void> {
    if (this.polling) return;
    this.polling = true;
    try {
      await this.serial(async () => {
        const handle = await this.handle();
        if (
          handle !== null &&
          (await this.deps.backends.changed(handle.config))
        )
          await this.loadNow(handle);
      });
    } finally {
      this.polling = false;
    }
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
    return this.serial(async () => {
      await this.stores.removed.prune(this.deps.now());
      await runDrain(this.drainContext());
    });
  }

  /** Empties the persisted queue (D9). */
  discardPending(): Promise<void> {
    this.inflight = undefined; // later loads must see this change
    return this.serial(async () => {
      await this.queue.clear();
      await this.stores.failed.clear();
      await this.stores.removed.clear();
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

  async write(op: WriteOp, from: WriteOrigin = {}): Promise<WriteOutcome> {
    return this.finish(await this.arrive(() => this.accept(op, from)));
  }

  /** Answers for a queued entry once its turn is over. */
  private async finish(
    entry: QueueEntry | WriteOutcome,
  ): Promise<WriteOutcome> {
    if ("status" in entry) return entry;
    this.waiters.add(entry.id);
    try {
      return await this.serial(() => this.run(entry.id));
    } finally {
      this.outcomes.delete(entry.id);
      this.waiters.delete(entry.id);
    }
  }

  /** Takes calls in the order they came, however long each one reads. */
  private arrive<T>(take: () => Promise<T>): Promise<T> {
    const run = this.arrivals.then(take);
    this.arrivals = run.catch(() => undefined);
    return run;
  }

  /** Queues the write, or tells why not. */
  private async accept(
    op: WriteOp,
    { id, tracker, after }: WriteOrigin,
  ): Promise<QueueEntry | WriteOutcome> {
    const failed = (error: TrackerErrorInfo): WriteOutcome => ({
      status: "failed",
      error,
    });
    if ((await this.handle()) === null) return failed(NOT_CONFIGURED);
    // add-page HLD §4.3: nothing is queued for a view-only tracker.
    if ((await this.access()) === "read-only") return failed(READ_ONLY_ERROR);
    const config = await this.stores.config.read();
    if ((await this.handle())?.queued === false)
      return this.serial(() =>
        runDirect(this.directContext(), op, configKey(config)),
      );
    if (tracker !== undefined && tracker !== config?.id)
      return failed(SWITCHED);
    // my-details HLD §6.3: the name it addresses was never given.
    const refused = after === undefined ? undefined : this.refused.get(after);
    if (refused !== undefined && refused.kept === undefined) {
      if (id !== undefined) this.refused.set(id, refused);
      return failed(refused.error);
    }
    const now = refused?.kept ? readdressed(op, refused.kept) : op;
    // Stamped with the tracker it was made for, so a switch cannot redirect it.
    // Persisted before any attempt.
    return this.queue.push(now, configKey(config), { id, needs: after });
  }

  /** Runs the queue up to the entry and tells its outcome. On the chain, with the id among the waiters. */
  private async run(id: string): Promise<WriteOutcome> {
    // A disconnect may have run between the push and this turn.
    if ((await this.handle()) === null) {
      await this.queue.remove(id);
      return { status: "failed", error: NOT_CONFIGURED };
    }
    // An earlier drain may already have run (or held back) this entry.
    if (!this.outcomes.has(id)) {
      await this.publishNow(); // board HLD §8.4: shown before the first attempt
      await runDrain(this.drainContext());
    }
    const outcome = this.outcomes.get(id);
    if (outcome) return outcome;
    return (await this.queue.load()).some((e) => e.id === id)
      ? { status: "queued", error: STILL_QUEUED, id }
      : { status: "failed", error: DISCARDED };
  }

  /**
   * my-details HLD §6.2: puts a removed detail back. It takes its place in the queue at once, so
   * later changes stay behind it; how far the removal got shows when its turn comes.
   */
  async undoRemoval({ id }: { id: string }): Promise<WriteOutcome> {
    return this.finish(
      await this.arrive(async () => {
        const target = configKey(await this.stores.config.read());
        const entries = await this.queue.load();
        const at = entries.findIndex((e) => e.id === id);
        const found =
          entries[at]?.tried?.removed ??
          (await this.stores.removed.find(id, target, this.deps.now()));
        const op = entries[at]?.op;
        if (found === undefined && op?.type !== "changeDetail")
          return { status: "failed", error: NOTHING_TO_UNDO };
        const row =
          found ??
          expectedRow(
            await this.stores.snapshot.read(),
            entries.slice(0, at),
            op,
          );
        return this.queue.push(
          { type: "changeDetail", change: { kind: "restore", ...row } },
          target,
          { undoes: { id, found: found !== undefined } },
        );
      }),
    );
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
    this.refused.set(entry.id, refusalOf(entry.op, error));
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

  /** board HLD §8.4: re-stores the snapshot with the current `pending` and `failed`, and the new `details` after a detail change. Runs on the chain. */
  private async publishNow(
    done: readonly QueueEntry[] = [],
    details?: readonly Detail[],
  ): Promise<void> {
    const snap = await this.stores.snapshot.read();
    if (snap === null) return;
    await this.stores.snapshot.write({
      ...(await this.withQueue(snap, done, snap)),
      ...(details ? { details: [...details] } : {}),
    });
  }

  private directContext(): DirectContext {
    return {
      now: this.deps.now,
      handle: () => this.handle(),
      loadNow: (handle, done) => this.loadNow(handle, done),
      publishError: async (handle, error) => {
        const prev = await this.stores.snapshot.read();
        const counts = {
          pendingWrites: await this.queue.length(),
          droppedWrites: await this.queue.dropped(),
        };
        const stale = staleSnapshot(handle, prev, false, error, counts);
        await this.stores.snapshot.write(await this.withQueue(stale, [], prev));
      },
    };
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
      publishNow: (done, details) => this.publishNow(done, details),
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
    if (outcome.status === "failed" && !this.refused.has(id))
      this.refused.set(id, { error: outcome.error });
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
          details,
          writeRefused,
          mainTabId,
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
          details,
          readOnly: flipped || access === "read-only",
          loadedAt: this.deps.now(),
          stale: false,
          ...counts,
          ...(mainTabId !== undefined ? { mainTabId } : {}),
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
      }
    }
    snapshot = await this.withQueue(snapshot, kept, prev);
    await this.stores.snapshot.write(snapshot);
    return snapshot;
  }
}
