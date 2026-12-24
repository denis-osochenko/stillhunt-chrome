import type {
  BackendProvider,
  BackendType,
  TrackerBackend,
  TrackerPreview,
} from "@/backends/types";
import type { BackendConfig } from "./backend-config";
import type { TrackerSnapshot } from "./contract/snapshot";
import type { ServiceStores } from "./stores";

export interface BackendHandle {
  backend: TrackerBackend;
  kind: TrackerSnapshot["backend"];
  source: TrackerSnapshot["source"];
  /** The config this handle was built from. */
  config: BackendConfig;
  /** Writes run at once and pages get no cached copy (excel HLD §4 E2). */
  immediate?: true;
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
    opts: Parameters<BackendProvider["create"]>[0],
  ): Promise<BackendConfig>;
  /** The config to store for `next`, which may keep the id of `current` (excel LLD §5). */
  adopt(
    next: BackendConfig,
    current: BackendConfig | null,
  ): Promise<BackendConfig>;
  /** Drops what is held for trackers other than `keep`; never fails. */
  prune(keep: BackendConfig | null): Promise<void>;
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
  /** Storage seam; defaults to `chromeStores()`. */
  stores?: ServiceStores;
  /** Signs out of Google when the tracker leaves it (excel LLD §8). */
  signOut?: () => Promise<void>;
}
