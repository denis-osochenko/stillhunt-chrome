import { TrackerError } from "@/errors";
import { trackerTitle } from "@/tracker/title";
import { configKey, type BackendConfig } from "./backend-config";
import { requireTracker } from "./access";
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
      c.backends.invalidate();
      await this.release(null);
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

  /** A handle left behind is harmless: the next switch drops it. */
  private async release(current: BackendConfig | null): Promise<void> {
    await this.core.backends
      .release(current)
      .catch((e: unknown) => console.warn("Could not forget old files", e));
  }

  /** Creates a tracker, stores it as the backend and loads it. */
  create(params: CreateParams): Promise<CreateResult> {
    const c = this.core;
    c.dropInflight();
    return c.serial(async () => {
      const discard = await this.guardPending(params.discardPending);
      const config = await c.backends.create(params.type, {
        title: params.title ?? trackerTitle(new Date(c.now())),
        statusMode: params.statusMode,
        ...(params.fileId !== undefined ? { fileId: params.fileId } : {}),
      });
      if (discard) await c.queue.clear(); // a failed create keeps the old writes
      // Stored before anything else can fail: the spreadsheet exists now.
      await c.stores.access.write(configKey(config) ?? "", "edit", c.now());
      await c.stores.config.write(config);
      await c.queue.clearDropped(); // a count about the previous tracker
      await c.stores.failed.clear();
      let folderMoveFailed = false;
      if (params.folderId !== undefined) {
        try {
          await c.backends.moveToFolder(config, params.folderId);
        } catch (e) {
          console.warn("Could not move the tracker into the folder", e);
          folderMoveFailed = true;
        }
      }
      await this.release(config);
      const handle = c.backends.forConfig(config);
      if (!handle.direct) await formatQuietly(handle);
      return { snapshot: await c.loadNow(handle), folderMoveFailed };
    });
  }

  /**
   * Connects an existing file. add-page HLD §4.2: asks Drive first. Editable:
   * ensure its schema, store the config, format, load. View-only: read it as
   * it is (it must already be a tracker), write nothing, store `read-only`.
   * A direct backend formats on every load.
   */
  open(params: OpenParams): Promise<TrackerSnapshot> {
    const c = this.core;
    c.dropInflight();
    return c.serial(async () => {
      const picked: BackendConfig = {
        type: params.type,
        id: params.fileId,
        name: params.name,
      };
      const discard = await this.guardPending(params.discardPending);
      const editable = await c.backends.canEdit(picked);
      const build = (config: BackendConfig) =>
        c.backends.forConfig(config, editable ? undefined : { readOnly: true });
      let handle = build(picked);
      if (editable) await handle.backend.ensureSchema();
      else await requireTracker(handle, params.name); // read again by loadNow: accepted cost
      if (discard) await c.queue.clear(); // a failed open keeps the old writes
      // Stored only now: a failed open leaves the current tracker untouched.
      const config = await c.backends.claim(
        picked,
        await c.stores.config.read(),
      );
      if (config !== picked) handle = build(config);
      const access = editable ? "edit" : "read-only";
      await c.stores.access.write(configKey(config) ?? "", access, c.now()); // before the config: a crash between the two leaves the old tracker reading as `edit`, which the Forbidden check corrects
      await c.stores.config.write(config);
      await c.queue.clearDropped(); // a count about the previous tracker
      await c.stores.failed.clear();
      await this.release(config);
      if (editable && !handle.direct) await formatQuietly(handle);
      return c.loadNow(handle);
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
