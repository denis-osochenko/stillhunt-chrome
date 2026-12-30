/** The copy of the tracker that pages and job sites see (HLD §7): from a load, or the last good one with what is wrong and what waits. Every method runs on the service's chain. */
import { toErrorInfo, type TrackerErrorInfo } from "@/errors";
import type { Detail } from "@/tracker/details";
import {
  READ_ONLY_ERROR,
  demoteIfViewOnly,
  failQueued,
  type Access,
} from "./access";
import { configKey } from "./backend-config";
import { NOT_CONFIGURED } from "./contract/outcomes";
import { emptySnapshot, type TrackerSnapshot } from "./contract/snapshot";
import { publishedQueue } from "./queue/published";
import type { EndedNames } from "./queue/ended-names";
import type { QueueEntry, WriteQueue } from "./queue/queue";
import { staleSnapshot } from "./stale-snapshot";
import type { ServiceStores } from "./stores";
import type { BackendHandle, TrackerServiceDeps } from "./types";

interface CopyDeps {
  deps: TrackerServiceDeps;
  stores: ServiceStores;
  queue: WriteQueue;
  ended: EndedNames;
  access(): Promise<Access>;
  fail(entry: QueueEntry, error: TrackerErrorInfo): Promise<void>;
}

export class PublishedCopy {
  private readonly deps: TrackerServiceDeps;
  private readonly stores: ServiceStores;
  private readonly queue: WriteQueue;
  /** The last drain stopped at a storage that is shut; the copy says why. */
  private isShut = false;

  constructor(private readonly core: CopyDeps) {
    this.deps = core.deps;
    this.stores = core.stores;
    this.queue = core.queue;
  }

  /** board HLD §8.4: re-stores the snapshot with the current `pending` and `failed`, and the new `details` after a detail change. */
  async refresh(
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

  /** The last good copy with this error; it stays until a write or a load gets through. */
  async shut(
    handle: BackendHandle,
    error: TrackerErrorInfo,
    done: readonly QueueEntry[],
  ): Promise<void> {
    const prev = await this.stores.snapshot.read();
    const stale = staleSnapshot(handle, prev, false, error, {
      pendingWrites: await this.queue.length(),
      droppedWrites: await this.queue.dropped(),
    });
    this.isShut = true;
    await this.stores.snapshot.write(await this.withQueue(stale, done, prev));
  }

  /** The copy that says why changes wait for a shut storage. A read alone would take the reason away while they still wait. */
  async shutWith(): Promise<TrackerSnapshot | null> {
    if (!this.isShut || (await this.queue.length()) === 0) return null;
    const shown = await this.stores.snapshot.read();
    return shown?.error === undefined ? null : shown;
  }

  async load(
    handle: BackendHandle | null,
    done: readonly QueueEntry[] = [],
  ): Promise<TrackerSnapshot> {
    this.isShut = false;
    const pendingWrites = await this.queue.length();
    const droppedWrites = await this.queue.dropped();
    const access = handle === null ? "edit" : await this.core.access();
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
          await failQueued(this.queue, (e) =>
            this.core.fail(e, READ_ONLY_ERROR),
          );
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

  private async withQueue(
    snap: TrackerSnapshot,
    done: readonly QueueEntry[],
    prev: TrackerSnapshot | null,
  ): Promise<TrackerSnapshot> {
    const queued = await this.queue.load();
    const current = configKey(await this.stores.config.read());
    const stored = await this.stores.snapshot.read();
    return {
      ...snap,
      ...publishedQueue(snap, queued, done, current, prev),
      failed: await this.stores.failed.read(),
      endedNames: this.core.ended.publish(stored, snap, current),
      // The clock keeps it rising when the stored copy was lost.
      rev: Math.max((stored?.rev ?? 0) + 1, this.deps.now()),
    };
  }
}
