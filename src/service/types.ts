import type {
  BackendType,
  TrackerBackend,
  TrackerPreview,
} from "@/backends/types";
import type { StatusMode } from "@/tracker/types";
import type { BackendConfig } from "./backend-config";
import type { TrackerSnapshot } from "./contract/snapshot";
import type { ServiceStores } from "./stores";

export interface BackendHandle {
  backend: TrackerBackend;
  kind: TrackerSnapshot["backend"];
  source: TrackerSnapshot["source"];
  /** The config this handle was built from. */
  config: BackendConfig;
  /** Writes are saved at once or fail (Excel HLD §5). */
  direct?: true;
}

/** Everything the service needs from a storage backend; hides the concrete one. */
export interface BackendFactory {
  /** Handle for the stored config, cached per config. Null when none is stored. */
  current(opts?: { readOnly?: boolean }): Promise<BackendHandle | null>;
  /** Handle for a config that is not stored yet. Throws NotConfigured when incomplete. */
  forConfig(
    config: BackendConfig,
    opts?: { readOnly?: boolean },
  ): BackendHandle;
  /** Creates a new tracker and returns the config that points at it. */
  create(
    type: BackendType,
    opts: { title: string; statusMode: StatusMode; fileId?: string },
  ): Promise<BackendConfig>;
  /** BadRequest when the backend has no folders. */
  moveToFolder(config: BackendConfig, folderId: string): Promise<void>;
  /** Previews a file: what opening it as a tracker would add. Reads only. */
  inspect(type: BackendType, id: string): Promise<TrackerPreview>;
  /** add-page HLD §4.2: whether the signed-in user may edit the tracker; true when the backend cannot tell. */
  canEdit(config: BackendConfig): Promise<boolean>;
  /** The config to store for a file just opened, given the tracker it replaces. */
  claim(
    config: BackendConfig,
    previous: BackendConfig | null,
  ): Promise<BackendConfig>;
  /** `current` is the tracker now: forgets every other file kept in this browser. */
  release(current: BackendConfig | null): Promise<void>;
  /** Drops the cached handle (account switch, disconnect). */
  invalidate(): void;
}

export interface TrackerServiceDeps {
  backends: BackendFactory;
  now: () => number;
  /** Storage seam; defaults to `chromeStores()`. */
  stores?: ServiceStores;
}
