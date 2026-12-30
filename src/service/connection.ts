import {
  isShut,
  toErrorInfo,
  TrackerError,
  type TrackerErrorInfo,
} from "@/errors";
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
import { formatQuietly } from "./queue/drain";
import type { WriteQueue } from "./queue/queue";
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
  /** Runs the changes that wait, then loads. */
  catchUp(handle: BackendHandle): Promise<TrackerSnapshot>;
  loadNow(handle: BackendHandle | null): Promise<TrackerSnapshot>;
}

/** Which tracker the extension is connected to: create, open, reconnect, disconnect. */
export class TrackerConnection {
  constructor(private readonly core: ConnectionCore) {}

  /** Forgets the tracker: empties the queue, removes the config, stores the empty snapshot. */
  disconnect(params?: { discardPending: boolean }): Promise<TrackerSnapshot> {
    const c = this.core;
    c.dropInflight();
    return c.serial(async () => {
      await this.guardPending(params?.discardPending ?? true);
      await c.queue.clear();
      await c.stores.failed.clear();
      await c.stores.removed.clear();
      await c.stores.config.write(null);
      await c.stores.access.clear();
      c.backends.invalidate();
      await this.keepOnly(null);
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
      await c.stores.removed.clear();
      let folderMoveFailed = false;
      if (params.folderId !== undefined) {
        try {
          await c.backends.moveToFolder(config, params.folderId);
        } catch (e) {
          console.warn("Could not move the tracker into the folder", e);
          folderMoveFailed = true;
        }
      }
      await this.keepOnly(config);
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
      const current = await this.joined(picked);
      const discard =
        current === null && (await this.guardPending(params.discardPending));
      const editable = await c.backends.canEdit(picked);
      const opts = editable ? undefined : { readOnly: true };
      let handle = c.backends.forConfig(picked, opts);
      if (editable) await handle.backend.ensureSchema();
      else await requireTracker(handle, params.name); // read again by loadNow: accepted cost
      const config = current ?? picked;
      if (current !== null) {
        await c.backends.rekey(picked.id, current);
        handle = c.backends.forConfig(current, opts);
      }
      const target = configKey(config) ?? "";
      if (discard) await c.queue.clear(); // a failed open keeps the old writes
      // Stored only now: a failed open leaves the current tracker untouched.
      const access = editable ? "edit" : "read-only";
      await c.stores.access.write(target, access, c.now()); // before the config: a crash between the two leaves the old tracker reading as `edit`, which the Forbidden check corrects
      await c.stores.config.write(config);
      if (current === null) {
        await c.queue.clearDropped(); // a count about the previous tracker
        await c.stores.failed.clear();
        await c.stores.removed.clear();
      }
      await this.keepOnly(config);
      if (editable) await formatQuietly(handle);
      return c.catchUp(handle);
    });
  }

  /**
   * excel LLD §10.3: the current tracker when the picked file is that tracker, else null. Then a
   * moved file, a file whose access was withdrawn, or a second computer joins the tracker instead
   * of switching every other computer to a new one, and its waiting changes stay.
   */
  private async joined(picked: BackendConfig): Promise<BackendConfig | null> {
    const c = this.core;
    const current = await c.stores.config.read();
    if (
      current === null ||
      current.type !== picked.type ||
      current.name !== picked.name ||
      current.id === picked.id ||
      !c.backends.watched(current)
    )
      return null;
    const same = await c.backends.sameFile(current, picked.id);
    if (same === true) return current;
    const problem = await this.problemOf(current);
    // Another file under the same name is the tracker only if the tracker's own is gone, so
    // moved. With no file to compare here, the name has to do.
    const joins =
      same === false ? problem?.file?.reason === "missing" : isShut(problem);
    return joins ? current : null;
  }

  /** What stops this browser from using the current tracker: as last shown, else as it is now. */
  private async problemOf(
    current: BackendConfig,
  ): Promise<TrackerErrorInfo | undefined> {
    const c = this.core;
    const shown = await c.stores.snapshot.read();
    if (shown?.source?.id === current.id && shown.error) return shown.error;
    try {
      await c.backends.inspect(current.type, current.id);
      return undefined;
    } catch (e) {
      return toErrorInfo(e);
    }
  }

  /** Files of trackers that are no longer connected; what stays by accident goes at a later start. */
  private async keepOnly(config: BackendConfig | null): Promise<void> {
    try {
      await this.core.backends.keepOnly(config);
    } catch (e) {
      console.warn("Could not drop the other tracker files", e);
    }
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
