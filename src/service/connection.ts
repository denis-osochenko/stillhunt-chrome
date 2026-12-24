import { TrackerError } from "@/errors";
import { trackerTitle } from "@/tracker/title";
import { configKey, type BackendConfig } from "./backend-config";
import { requireTracker, type Access } from "./access";
import {
  NOT_CONFIGURED,
  type CreateParams,
  type CreateResult,
  type OpenParams,
} from "./contract/outcomes";
import type { TrackerSnapshot } from "./contract/snapshot";
import { formatQuietly } from "./drain";
import type { WriteQueue } from "./queue";
import type { ServiceStores } from "./stores";
import type { BackendFactory, BackendHandle } from "./types";

/** What the connection calls need from the service. */
export interface ConnectionCore {
  backends: BackendFactory;
  stores: ServiceStores;
  queue: WriteQueue;
  now(): number;
  /** Runs `fn` on the service's one promise chain. */
  serial<T>(fn: () => Promise<T>): Promise<T>;
  /** Later loads must not join a load started before a connection change. */
  dropInflight(): void;
  handle(): Promise<BackendHandle | null>;
  loadNow(handle: BackendHandle | null): Promise<TrackerSnapshot>;
  signOut?: () => Promise<void>;
}

/** Which tracker the extension is connected to: create, open, reconnect, disconnect. */
export class TrackerConnection {
  constructor(private readonly core: ConnectionCore) {}

  /** Forgets the tracker: empties the queue, removes the config, stores the empty snapshot. */
  disconnect(): Promise<TrackerSnapshot> {
    const c = this.core;
    c.dropInflight();
    return c.serial(async () => {
      await c.queue.clear();
      await c.stores.failed.clear();
      await c.stores.config.write(null);
      await c.stores.access.clear();
      await c.backends.prune(null);
      c.backends.invalidate();
      return c.loadNow(null);
    });
  }

  /**
   * D9: refuse with PendingWrites unless the caller chose to discard them.
   * Returns whether there is something to discard; the caller clears the queue
   * only once the switch can no longer fail (see create and open).
   */
  private async guardPending(discard: boolean | undefined): Promise<boolean> {
    if ((await this.core.queue.length()) === 0) return false;
    if (!discard)
      throw new TrackerError(
        "PendingWrites",
        "Some changes have not been saved to the current tracker yet.",
      );
    return true;
  }

  /**
   * Stores `config` as the connected tracker, editable or not, and forgets what
   * was held for the one before it (excel LLD §8).
   */
  private async connect(config: BackendConfig, access: Access): Promise<void> {
    const c = this.core;
    // Access first: a crash between the two leaves the old tracker reading as `edit`, which the Forbidden check corrects.
    await c.stores.access.write(configKey(config) ?? "", access, c.now());
    await c.stores.config.write(config);
    await c.queue.clearDropped(); // a count about the previous tracker
    await c.stores.failed.clear();
    await c.backends.prune(config);
    c.backends.invalidate();
  }

  /** excel HLD §4: a tracker that moved from Google to a file needs no Google sign-in; best effort. */
  private async leaveGoogle(
    previous: BackendConfig | null,
    next: BackendConfig,
  ): Promise<void> {
    if (previous?.type !== "google-sheets" || next.type !== "excel") return;
    try {
      await this.core.signOut?.();
    } catch (e) {
      console.warn("Could not sign out of Google", e);
    }
  }

  /** Creates a tracker, stores it as the backend and loads it. */
  create(params: CreateParams): Promise<CreateResult> {
    const c = this.core;
    c.dropInflight();
    return c.serial(async () => {
      const discard = await this.guardPending(params.discardPending);
      const previous = await c.stores.config.read();
      const made = await c.backends.create(params.type, {
        title: params.title ?? trackerTitle(new Date(c.now())),
        statusMode: params.statusMode,
        ...(params.fileId === undefined ? {} : { fileId: params.fileId }),
      });
      if (discard) await c.queue.clear(); // a failed create keeps the old writes
      // Stored before anything else can fail: the spreadsheet exists now.
      const config = await c.backends.adopt(made, previous);
      await this.connect(config, "edit");
      let folderMoveFailed = false;
      if (params.folderId !== undefined) {
        try {
          await c.backends.moveToFolder(config, params.folderId);
        } catch (e) {
          console.warn("Could not move the tracker into the folder", e);
          folderMoveFailed = true;
        }
      }
      const handle = c.backends.forConfig(config);
      await formatQuietly(handle);
      const snapshot = await c.loadNow(handle);
      await this.leaveGoogle(previous, config);
      return { snapshot, folderMoveFailed };
    });
  }

  /**
   * Connects an existing Sheet. add-page HLD §4.2: asks Drive first. Editable:
   * ensure its schema, store the config, format, load. View-only: read it as
   * it is (it must already be a tracker), write nothing, store `read-only`.
   */
  open(params: OpenParams): Promise<TrackerSnapshot> {
    const c = this.core;
    c.dropInflight();
    return c.serial(async () => {
      const config: BackendConfig = {
        type: params.type,
        id: params.fileId,
        name: params.name,
      };
      const discard = await this.guardPending(params.discardPending);
      const previous = await c.stores.config.read();
      const editable = await c.backends.canEdit(config);
      const readOnly = editable ? undefined : { readOnly: true };
      const handle = c.backends.forConfig(config, readOnly);
      if (editable) await handle.backend.ensureSchema();
      else await requireTracker(handle, params.name); // read again by loadNow: accepted cost
      if (discard) await c.queue.clear(); // a failed open keeps the old writes
      // Stored only now: a failed open leaves the current tracker untouched.
      const adopted = await c.backends.adopt(config, previous);
      await this.connect(adopted, editable ? "edit" : "read-only");
      const connected =
        adopted === config ? handle : c.backends.forConfig(adopted, readOnly);
      if (editable) await formatQuietly(connected);
      const snapshot = await c.loadNow(connected);
      await this.leaveGoogle(previous, adopted);
      return snapshot;
    });
  }

  /**
   * add-page HLD §4.2: the user's Reconnect or Switch. Re-checks access,
   * stores it and reloads; editable runs the formatting pass first. A failing
   * check leaves the access as it was and rethrows.
   */
  reconnect(): Promise<TrackerSnapshot> {
    const c = this.core;
    c.dropInflight();
    return c.serial(async () => {
      const config = await c.stores.config.read();
      if (config === null)
        throw new TrackerError(NOT_CONFIGURED.code, NOT_CONFIGURED.message);
      const editable = await c.backends.canEdit(config);
      await c.stores.access.write(
        configKey(config) ?? "",
        editable ? "edit" : "read-only",
        c.now(),
      );
      c.backends.invalidate();
      const handle = await c.handle();
      if (editable && handle !== null) await formatQuietly(handle);
      return c.loadNow(handle);
    });
  }
}
