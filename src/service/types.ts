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
  /** Drops the cached handle (account switch, disconnect). */
  invalidate(): void;
}

export interface TrackerServiceDeps {
  backends: BackendFactory;
  now: () => number;
  /** The stored files of Excel trackers; absent in tests without them. */
  files?: {
    /** Stores the file of `from` under `to`. */
    move(from: string, to: string): Promise<void>;
    /** Forgets every file but one; null forgets all. */
    keepOnly(id: string | null): Promise<void>;
  };
  /** Storage seam; defaults to `chromeStores()`. */
  stores?: ServiceStores;
}
