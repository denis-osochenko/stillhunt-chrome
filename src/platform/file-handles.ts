/**
 * The file handles the user picked, by id, in this browser's IndexedDB
 * (excel LLD §3). Only a structured clone keeps a handle usable, so
 * chrome.storage cannot hold it.
 */
import { storageKey } from "@/config";

const DATABASE = storageKey("files");
const STORE = "handles";

type Mode = { mode: "read" | "readwrite" };

/** The part of FileSystemFileHandle in use (Excel storage PRD §14.3). */
export interface FileHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Uint8Array<ArrayBuffer>): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
  queryPermission(d: Mode): Promise<PermissionState>;
  requestPermission(d: Mode): Promise<PermissionState>;
}

function settled<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () =>
      reject(r.error ?? new Error("The file store did not answer"));
  });
}

async function withStore<T>(
  mode: IDBTransactionMode,
  fn: (s: IDBObjectStore) => Promise<T>,
): Promise<T> {
  const open = indexedDB.open(DATABASE, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE);
  const db = await settled(open);
  try {
    const tx = db.transaction(STORE, mode);
    const done = new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = tx.onerror = () =>
        reject(tx.error ?? new Error("The file store did not answer"));
    });
    const [value] = await Promise.all([fn(tx.objectStore(STORE)), done]);
    return value;
  } finally {
    db.close();
  }
}

export async function putHandle(id: string, h: FileHandle): Promise<void> {
  await withStore("readwrite", (s) => settled(s.put(h, id)));
}

/** Null when this browser never picked the file. */
export async function getHandle(id: string): Promise<FileHandle | null> {
  const h = await withStore("readonly", (s) =>
    settled<unknown>(s.get(id) as IDBRequest<unknown>),
  );
  return (h as FileHandle | undefined) ?? null;
}

/** Forgets every handle but the one with this id; null forgets all. */
export async function keepOnlyHandle(id: string | null): Promise<void> {
  await withStore("readwrite", async (s) => {
    const keys = await settled(s.getAllKeys());
    await Promise.all(
      keys.filter((k) => k !== id).map((k) => settled(s.delete(k))),
    );
  });
}
