/** File handles in IndexedDB: a page stores them, the worker reads them (excel LLD §4.1). */
import type { HandleStore } from "@/backends/excel/file";
import { storageKey } from "@/config";

const STORE = "handles";

function opened(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(storageKey("files"), 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** One transaction: resolves with the result of the request `use` returns, once committed. */
async function run<T>(
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await opened();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const request = use(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}

export function indexedDbHandles(): HandleStore {
  return {
    async get(id) {
      const found = await run<unknown>("readonly", (s) => s.get(id));
      return (found as FileSystemFileHandle | undefined) ?? null;
    },
    async put(id, handle) {
      await run("readwrite", (s) => s.put(handle, id));
    },
    async remove(id) {
      await run("readwrite", (s) => s.delete(id));
    },
    async keepOnly(id) {
      await run("readwrite", (s) => {
        const keys = s.getAllKeys();
        keys.onsuccess = () => {
          for (const key of keys.result) if (key !== id) s.delete(key);
        };
        return keys;
      });
    },
  };
}
