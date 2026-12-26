import { readBackendConfig, writeBackendConfig } from "./backend-config";
import type { BackendConfig } from "./backend-config";
import { clearAccess, readAccess, writeAccess, type Access } from "./access";
import { readSnapshot, writeSnapshot } from "./contract/snapshot";
import type { TrackerSnapshot } from "./contract/snapshot";
import { failedStore, refusedStore, settledStore } from "./published";

/** Everything the service keeps in storage, except the queue, behind one seam. The config lives in storage.sync, the rest in storage.local (the snapshot also gets a storage.session copy for pages). */
export interface ServiceStores {
  config: {
    read(): Promise<BackendConfig | null>;
    write(c: BackendConfig | null): Promise<void>;
  };
  access: {
    read(target: string | undefined): Promise<Access>;
    write(target: string, a: Access, now: number): Promise<void>;
    clear(): Promise<void>;
  };
  snapshot: {
    read(): Promise<TrackerSnapshot | null>;
    write(s: TrackerSnapshot): Promise<void>;
  };
  failed: typeof failedStore;
  settled: typeof settledStore;
  refused: typeof refusedStore;
}

/** The stores over chrome.storage.local. */
export function chromeStores(): ServiceStores {
  return {
    config: { read: readBackendConfig, write: writeBackendConfig },
    access: { read: readAccess, write: writeAccess, clear: clearAccess },
    snapshot: { read: readSnapshot, write: writeSnapshot },
    failed: failedStore,
    settled: settledStore,
    refused: refusedStore,
  };
}
