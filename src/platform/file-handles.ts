/**
 * The handles of picked files, in IndexedDB: a handle is no JSON, so neither `chrome.storage` nor
 * a message can carry it (excel HLD §5.1). The page stores one, the worker reads it by its id.
 */
import type { HandleStore } from "@/backends/excel/provider";
import type { TrackerFileHandle } from "@/backends/excel/tracker-file";

const DB = "sh-files";
const STORE = "handles";
/** How long a pick that led to nothing may stay: a set-up in another tab may still use it. */
export const UNUSED_MS = 24 * 60 * 60 * 1000;

interface StoredHandle {
  handle: TrackerFileHandle;
  /** When it was picked. */
  at: number;
}

export interface FileHandles extends HandleStore {
  /** Keeps a handle and returns its new id. */
  add(handle: TrackerFileHandle): Promise<string>;
  /** Drops handles picked more than `UNUSED_MS` ago, except that of `id`. */
  dropUnused(id: string | null): Promise<void>;
}

const answer = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB"));
  });

export function browserFileHandles(now: () => number = Date.now): FileHandles {
  let db: Promise<IDBDatabase> | undefined;

  const open = (): Promise<IDBDatabase> => {
    db ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(DB, 1);
      request.onupgradeneeded = () => {
        request.result.createObjectStore(STORE);
      };
      request.onsuccess = () => {
        // Chrome may close it under us (storage cleared): the next call opens it anew.
        request.result.onclose = () => {
          db = undefined;
        };
        resolve(request.result);
      };
      request.onerror = () => reject(request.error ?? new Error("IndexedDB"));
    }).catch((e: unknown) => {
      db = undefined;
      throw e;
    });
    return db;
  };

  /** Runs `fn` in one transaction and waits until it is on disk. */
  const change = async (
    fn: (store: IDBObjectStore) => Promise<void> | void,
  ): Promise<void> => {
    const tx = (await open()).transaction(STORE, "readwrite");
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error ?? new Error("IndexedDB"));
    });
    await fn(tx.objectStore(STORE));
    await done;
  };

  const get = (store: IDBObjectStore, id: string) =>
    answer<StoredHandle | undefined>(store.get(id));

  /** Deletes every handle `drop` names. */
  const sweep = (
    drop: (id: string, entry: StoredHandle | undefined) => boolean,
  ): Promise<void> =>
    change(async (store) => {
      for (const key of await answer(store.getAllKeys())) {
        const id = String(key);
        if (drop(id, await get(store, id))) store.delete(id);
      }
    });

  return {
    async add(handle) {
      const id = crypto.randomUUID();
      await change((store) => {
        store.put({ handle, at: now() } satisfies StoredHandle, id);
      });
      return id;
    },
    async read(id) {
      const store = (await open())
        .transaction(STORE, "readonly")
        .objectStore(STORE);
      return (await get(store, id))?.handle ?? null;
    },
    rekey: (from, to) =>
      change(async (store) => {
        const entry = await get(store, from);
        if (entry === undefined) return;
        store.put(entry, to);
        store.delete(from);
      }),
    keepOnly: (id) => sweep((key) => key !== id),
    dropUnused: (id) =>
      sweep(
        (key, entry) => key !== id && !(entry && now() - entry.at < UNUSED_MS),
      ),
  };
}
