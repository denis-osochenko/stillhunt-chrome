// The picked file handles, by tracker id, in IndexedDB: a handle is the one
// thing storage.local cannot hold, and no web page can reach this database.
import { storageKey } from "@/config";

const DB = storageKey("files");
const STORE = "handles";

export interface FileHandles {
  get(id: string): Promise<FileSystemFileHandle | null>;
  put(id: string, handle: FileSystemFileHandle): Promise<void>;
  move(from: string, to: string): Promise<void>;
  /** Forgets every handle but this one. */
  keepOnly(id: string | null): Promise<void>;
}

const done = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export function fileHandles(factory?: IDBFactory): FileHandles {
  function open(): Promise<IDBDatabase> {
    const request = (factory ?? indexedDB).open(DB, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE);
    };
    return done(request);
  }

  /** One transaction on a database opened for it; resolves once committed. */
  async function transaction<T>(
    mode: IDBTransactionMode,
    run: (store: IDBObjectStore) => Promise<T>,
  ): Promise<T> {
    const db = await open();
    try {
      const tx = db.transaction(STORE, mode);
      const committed = new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
      const result = await run(tx.objectStore(STORE));
      await committed;
      return result;
    } finally {
      db.close();
    }
  }

  return {
    get: (id) =>
      transaction("readonly", async (store) => {
        const found = await done(store.get(id));
        return (found as FileSystemFileHandle | undefined) ?? null;
      }),
    put: (id, handle) =>
      transaction("readwrite", async (store) => {
        await done(store.put(handle, id));
      }),
    move: (from, to) =>
      transaction("readwrite", async (store) => {
        const found = await done(store.get(from));
        if (found === undefined || from === to) return;
        store.put(found, to);
        store.delete(from);
      }),
    keepOnly: (id) =>
      transaction("readwrite", async (store) => {
        for (const key of await done(store.getAllKeys()))
          if (key !== id) store.delete(key);
      }),
  };
}
