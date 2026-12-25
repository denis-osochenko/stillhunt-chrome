/** Keeps the file handles of the Excel trackers in IndexedDB, where Chrome stores them across restarts. */
import { storageKey } from "@/config";
import type { FileHandle } from "@/backends/excel-file/file";

/** A handle as the extension uses it; a Chrome FileSystemFileHandle is one. */
export type FileHandleLike = FileHandle;

export interface HandleStore {
  get(id: string): Promise<FileHandleLike | null>;
  put(id: string, handle: FileHandleLike): Promise<void>;
  /** Keeps only the handle of `id` (null: none); the others are dropped. */
  retain(id: string | null): Promise<void>;
}

const VERSION = 1;
const STORE = "handles";

function openDatabase(idb: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = idb.open(storageKey("files"), VERSION);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function done<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** The handle store on the given IndexedDB (the page's own by default); the database opens once. */
export function indexedDbHandles(idb: IDBFactory = indexedDB): HandleStore {
  let database: Promise<IDBDatabase> | undefined;
  const objects = async (mode: IDBTransactionMode): Promise<IDBObjectStore> => {
    // A failed open is forgotten, so the next call opens again.
    database ??= openDatabase(idb).catch((e: unknown) => {
      database = undefined;
      throw e;
    });
    return (await database).transaction(STORE, mode).objectStore(STORE);
  };
  return {
    async get(id) {
      const request = (await objects("readonly")).get(id);
      return (await done(request)) ?? null;
    },
    async put(id, handle) {
      const request = (await objects("readwrite")).put(handle, id);
      await done(request);
    },
    async retain(id) {
      const store = await objects("readwrite");
      const keys = await done(store.getAllKeys());
      await Promise.all(
        keys
          .filter((key) => id === null || key !== id)
          .map((key) => done(store.delete(key))),
      );
    },
  };
}
