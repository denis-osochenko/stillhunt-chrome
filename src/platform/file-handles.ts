/** References to the files the user picked (Excel storage HLD §1). IndexedDB: the only store a file handle survives in, shared by the pages and the worker. */
import { STORAGE_PREFIX } from "@/config";

/** The parts of Chrome's file handle that TypeScript's DOM types leave out. */
export interface FileHandle extends FileSystemFileHandle {
  queryPermission(o: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission(o: {
    mode: "read" | "readwrite";
  }): Promise<PermissionState>;
}

export interface FileHandleStore {
  get(id: string): Promise<FileHandle | null>;
  put(id: string, handle: FileHandle): Promise<void>;
  /** Files the handle stored as `from` under `to`. */
  move(from: string, to: string): Promise<void>;
  /** Drops every handle but `id`'s; null: all of them. */
  keepOnly(id: string | null): Promise<void>;
}

const DB_NAME = STORAGE_PREFIX;
const STORE = "files";

function done<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => Promise<T>,
): Promise<T> {
  const open = indexedDB.open(DB_NAME, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE);
  const db = await done(open);
  try {
    const tx = db.transaction(STORE, mode);
    const committed = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
    committed.catch(() => {}); // reported below, or by `run`
    const value = await run(tx.objectStore(STORE));
    await committed;
    return value;
  } finally {
    db.close();
  }
}

export const fileHandles: FileHandleStore = {
  get: (id) =>
    withStore(
      "readonly",
      async (s) => ((await done(s.get(id))) as FileHandle | undefined) ?? null,
    ),
  put: (id, handle) =>
    withStore("readwrite", async (s) => {
      await done(s.put(handle, id));
    }),
  move: (from, to) =>
    withStore("readwrite", async (s) => {
      const handle: unknown = await done(s.get(from));
      if (handle === undefined || from === to) return;
      await done(s.put(handle, to));
      await done(s.delete(from));
    }),
  keepOnly: (id) =>
    withStore("readwrite", async (s) => {
      for (const key of await done(s.getAllKeys()))
        if (key !== id) await done(s.delete(key));
    }),
};
