/**
 * The handles Chrome gives for the files the user chose, kept in IndexedDB: the
 * only storage that can hold them. Pages and the worker share it. A handle is
 * a reference, not access: Chrome keeps that apart (Excel HLD §3).
 */
import { storageKey } from "@/config";

const DB = storageKey("files");
const STORE = "handles";

export interface HandleStore<T> {
  get(id: string): Promise<T | undefined>;
  put(id: string, handle: T): Promise<void>;
  /** Forgets every handle except `keep`. */
  keepOnly(keep: string | null): Promise<void>;
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export function createHandleStore<T>(
  factory: () => IDBFactory = () => indexedDB,
): HandleStore<T> {
  /** One short connection per call: nothing to reopen after the worker sleeps. */
  async function using<R>(
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => Promise<R>,
  ): Promise<R> {
    const open = factory().open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    const db = await done(open);
    try {
      return await fn(db.transaction(STORE, mode).objectStore(STORE));
    } finally {
      db.close();
    }
  }
  return {
    get: (id) => using("readonly", (s) => done<T | undefined>(s.get(id))),
    put: (id, handle) =>
      using("readwrite", async (s) => void (await done(s.put(handle, id)))),
    keepOnly: (keep) =>
      using("readwrite", async (s) => {
        for (const key of await done(s.getAllKeys()))
          if (key !== keep) await done(s.delete(key));
      }),
  };
}

/** What the backend and the pages call on a handle; the permission calls are missing from the DOM types. */
export type StoredHandle = Omit<FileSystemFileHandle, "createWritable"> & {
  createWritable(): Promise<FileSystemWritableFileStream>;
  queryPermission(o: {
    mode: "read" | "readwrite";
  }): Promise<"granted" | "denied" | "prompt">;
  requestPermission(o: {
    mode: "read" | "readwrite";
  }): Promise<"granted" | "denied" | "prompt">;
};

export const fileHandles = createHandleStore<StoredHandle>();
