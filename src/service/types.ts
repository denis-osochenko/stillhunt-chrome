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
  /** Changes go straight to the backend, never through the queue. */
  direct?: true;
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
    opts: { title: string; statusMode: StatusMode; id?: string },
  ): Promise<BackendConfig>;
  /** BadRequest when the backend has no folders. */
  moveToFolder(config: BackendConfig, folderId: string): Promise<void>;
  /** Previews a file: what opening it as a tracker would add. Reads only. */
  inspect(type: BackendType, id: string): Promise<TrackerPreview>;
  /** add-page HLD §4.2: whether the signed-in user may edit the tracker; true when the backend cannot tell. */
  canEdit(config: BackendConfig): Promise<boolean>;
  /** Makes the file opened as `config.id` the one known as `id`; the new config. */
  promote(config: BackendConfig, id: string): Promise<BackendConfig>;
  /** Drops what the browser holds about files other than the connected one. Never fails. */
  keepOnly(config: BackendConfig | null): Promise<void>;
  /** Drops the cached handle (account switch, disconnect). */
  invalidate(): void;
}

export interface TrackerServiceDeps {
  backends: BackendFactory;
  now: () => number;
  /** Storage seam; defaults to `chromeStores()`. */
  stores?: ServiceStores;
}
