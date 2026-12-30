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
import type {
  BackendFactory,
  BackendHandle,
  TrackerServiceDeps,
} from "./types";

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
  files?: TrackerServiceDeps["files"];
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
      await this.keepFile(null);
      return c.loadNow(null);
    });
  }

  /** Forgets the files of earlier trackers; not worth failing a switch over. */
  private async keepFile(config: BackendConfig | null): Promise<void> {
    const id = config?.type === "excel-file" ? config.id : null;
    try {
      await this.core.files?.keepOnly(id);
    } catch (e) {
      console.warn("Could not forget the earlier files", e);
    }
  }

  /**
   * The current file opened again (it was moved, or this is another
   * computer) keeps its id, so the other computers of the profile stay
   * connected to it.
   */
  private async sameFile(config: BackendConfig): Promise<BackendConfig> {
    const { files, stores } = this.core;
    if (config.type !== "excel-file" || files === undefined) return config;
    const current = await stores.config.read();
    if (
      current?.type !== config.type ||
      current.name !== config.name ||
      current.id === config.id
    )
      return config;
    await files.move(config.id, current.id);
    return current;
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
      await this.keepFile(config);
      const handle = c.backends.forConfig(config);
      await formatQuietly(handle);
      return { snapshot: await c.loadNow(handle), folderMoveFailed };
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
      const picked: BackendConfig = {
        type: params.type,
        id: params.fileId,
        name: params.name,
      };
      const discard = await this.guardPending(params.discardPending);
      const editable = await c.backends.canEdit(picked);
      const options = editable ? undefined : { readOnly: true };
      let handle = c.backends.forConfig(picked, options);
      if (editable) await handle.backend.ensureSchema();
      else await requireTracker(handle, params.name); // read again by loadNow: accepted cost
      if (discard) await c.queue.clear(); // a failed open keeps the old writes
      const config = await this.sameFile(picked);
      if (config !== picked) handle = c.backends.forConfig(config, options);
      const target = configKey(config) ?? "";
      // Stored only now: a failed open leaves the current tracker untouched.
      const access = editable ? "edit" : "read-only";
      await c.stores.access.write(target, access, c.now()); // before the config: a crash between the two leaves the old tracker reading as `edit`, which the Forbidden check corrects
      await c.stores.config.write(config);
      await c.queue.clearDropped(); // a count about the previous tracker
      await c.stores.failed.clear();
      await this.keepFile(config);
      if (editable) await formatQuietly(handle);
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
