/**
 * The files the user chose, by id. Chrome's file handles survive a restart
 * only in IndexedDB; extension pages and the worker share this one store.
 */
import { PRODUCT_NAME } from "@/config";

const DB_NAME = `${PRODUCT_NAME.toLowerCase()}-files`;
const STORE = "handles";

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error as DOMException);
  });
}

/** Runs `use` in one transaction and resolves with its request's result once that is stored. */
async function run<T>(
  mode: IDBTransactionMode,
  use: (store: IDBObjectStore) => IDBRequest<T> | undefined,
): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = use(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error as DOMException);
      tx.onabort = () => reject(tx.error as DOMException);
    });
  } finally {
    db.close();
  }
}

export async function putFile(
  id: string,
  handle: FileSystemFileHandle,
): Promise<void> {
  await run("readwrite", (s) => s.put(handle, id));
}

export async function getFile(
  id: string,
): Promise<FileSystemFileHandle | undefined> {
  return run<FileSystemFileHandle | undefined>("readonly", (s) => s.get(id));
}

/** Stores the file of `from` under `to`, in place of the one there. */
export async function moveFile(from: string, to: string): Promise<void> {
  const handle = await getFile(from);
  if (handle === undefined) return;
  await run("readwrite", (s) => {
    s.put(handle, to);
    return s.delete(from);
  });
}

/** Forgets every file but one; null forgets all. */
export async function keepOnlyFile(id: string | null): Promise<void> {
  const keys = (await run("readonly", (s) => s.getAllKeys())) ?? [];
  await run("readwrite", (s) => {
    for (const k of keys) if (k !== id) s.delete(k);
    return undefined;
  });
}
