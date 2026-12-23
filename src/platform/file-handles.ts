/**
 * The browser's file handles, kept in IndexedDB (excel PRD §3). Chrome's
 * storage API cannot hold a handle, but IndexedDB can, and the extension
 * pages and the worker both see the same database.
 */
const DB_NAME = "stillhunt-files";
const STORE = "handles";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

/** One request in one transaction; resolves with the request's result once the transaction commits. */
async function run<T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = action(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error("file store aborted"));
    });
  } finally {
    db.close();
  }
}

/** Stores the handle under `id` (the tracker's config id). */
export async function saveHandle(
  id: string,
  handle: FileSystemFileHandle,
): Promise<void> {
  await run("readwrite", (s) => s.put(handle, id));
}

/** The handle stored under `id`, or null. */
export async function loadHandle(
  id: string,
): Promise<FileSystemFileHandle | null> {
  const value = await run<unknown>("readonly", (s) => s.get(id));
  return (value as FileSystemFileHandle | undefined) ?? null;
}

/** Removes the handle under `id`; a missing one is not an error. */
export async function deleteHandle(id: string): Promise<void> {
  await run("readwrite", (s) => s.delete(id));
}
