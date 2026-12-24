import { toErrorInfo, type TrackerErrorInfo } from "@/errors";
import { signOut } from "@/platform/auth";
import {
  DEFAULT_BACKEND,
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
  type CreateParams,
  type CreateResult,
  type OpenParams,
  type StorageInfo,
  type WriteOutcome,
} from "./contract/outcomes";
import { runDrain, type DrainContext } from "./drain";
import { WriteQueue, type QueueEntry } from "./queue";
import { publishedQueue, toFailedWrite } from "./published";
import { chromeStores, type ServiceStores } from "./stores";
import type { BackendHandle, TrackerServiceDeps } from "./types";
import { emptySnapshot, type TrackerSnapshot } from "./contract/snapshot";
import { freshSnapshot, staleSnapshot } from "./stale-snapshot";

/**
 * True when the error describes a problem with the tracker file itself
 * (PRD §7.1, §7.2): the pages show it as the file's state, not as a failed
 * edit. Errors carry a §7.2 reason, or are one of the codes a file problem
 * maps to without one (withdrawn access, a moved file, a locked file).
 */
const FILE_PROBLEM_CODES = new Set(["NoFileAccess", "NotFound", "ReadOnly"]);
function isFileProblem(info: TrackerErrorInfo): boolean {
  return info.reason !== undefined || FILE_PROBLEM_CODES.has(info.code);
}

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
      signOutGoogle: () => signOut(),
    });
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
      // PRD §5: the Excel file is read from disk every time; a stored copy is never fresh.
      if (maxAgeMs > 0 && handle !== null && handle.kind !== "excel-file") {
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

  /** add-page HLD §4: the stored access of the current tracker. */
  private async access(): Promise<Access> {
    return this.stores.access.read(configKey(await this.stores.config.read()));
  }

  /** The current tracker's handle, built for the stored access (read-only: no formatting, no sort). */
  private async handle(): Promise<BackendHandle | null> {
    const readOnly = (await this.access()) === "read-only";
    return this.deps.backends.current(readOnly ? { readOnly } : undefined);
  }

  /** What opening the file as a tracker would add; reads only. PRD §4.4. */
  inspect(params: {
    fileId: string;
    type?: BackendType;
  }): Promise<TrackerPreview> {
    return this.deps.backends.inspect(
      params.type ?? DEFAULT_BACKEND,
      params.fileId,
    );
  }

  disconnect(): Promise<TrackerSnapshot> {
    return this.connection.disconnect();
  }

  /** PRD §6, §7.3: what the profile knows about the storage; null when nothing is connected. */
  async storage(): Promise<StorageInfo | null> {
    const config = await this.stores.config.read();
    if (config === null) return null;
    return {
      type: config.type,
      name: config.name ?? "",
      hasFile: await this.deps.backends.hasFile(config),
    };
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

  async write(op: WriteOp): Promise<WriteOutcome> {
    if ((await this.handle()) === null)
      return { status: "failed", error: NOT_CONFIGURED };
    // add-page HLD §4.3: nothing is queued for a view-only tracker.
    if ((await this.access()) === "read-only")
      return { status: "failed", error: READ_ONLY_ERROR };
    // PRD §5: an Excel change saves at once or fails; it is never queued.
    const config = await this.stores.config.read();
    if (config?.type === "excel-file") return this.writeDirect(op);
    // Stamped with the tracker it was made for, so a switch cannot redirect it.
    const target = configKey(config);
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

  /**
   * PRD §5: the Excel file saves one change at a time, on the serial chain, and
   * reports done or failed — the file is never left with a pending write.
   */
  private async writeDirect(op: WriteOp): Promise<WriteOutcome> {
    return this.serial(async () => {
      const handle = await this.handle();
      if (handle === null) return { status: "failed", error: NOT_CONFIGURED };
      try {
        const result = await runOp(handle.backend, op);
        // PRD §5: a read follows every save, so the shown copy is the saved file.
        await this.loadNow(handle);
        return { status: "done", result };
      } catch (e) {
        const info = toErrorInfo(e);
        // PRD §7.2: a write the file refused puts the copy in the problem state.
        if (isFileProblem(info)) await this.noteFileProblem(handle, info);
        return { status: "failed", error: info };
      }
    });
  }

  /**
   * PRD §7.2: records a file problem in the stored snapshot — the pages show
   * the problem state and the last good copy until a read succeeds again.
   */
  private async noteFileProblem(
    handle: BackendHandle,
    error: TrackerErrorInfo,
  ): Promise<void> {
    const counts = {
      pendingWrites: await this.queue.length(),
      droppedWrites: await this.queue.dropped(),
    };
    const prev = await this.stores.snapshot.read();
    const snapshot = await this.withQueue(
      staleSnapshot(handle, prev, true, error, counts),
      [],
      prev,
    );
    await this.stores.snapshot.write(snapshot);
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
          writeError,
          mainTabId,
        } = await handle.backend.load();
        // PRD §7.2: for an Excel file a refused cosmetic write is the file's
        // problem state, shown with the rows that were read fine.
        const excelProblem =
          handle.kind === "excel-file" && writeError !== undefined;
        // add-page HLD §4.2: a refused cosmetic write may mean view-only.
        const flipped =
          !excelProblem &&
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
          readOnly: flipped || access === "read-only" || excelProblem,
          loadedAt: this.deps.now(),
          stale: false,
          ...counts,
          ...(excelProblem ? { error: writeError } : {}),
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
