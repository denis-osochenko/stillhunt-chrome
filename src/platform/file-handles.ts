/**
 * The picked tracker files, kept in the extension's IndexedDB: the one place a
 * file handle survives, shared by the pages and the worker (Excel HLD §5).
 */
const DATABASE = "sh-files";
const STORE = "handles";

/** Runs one request on the store and waits for its transaction. */
async function run<T>(
  mode: IDBTransactionMode,
  request: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const open = indexedDB.open(DATABASE, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onsuccess = () => resolve(open.result);
    open.onerror = () => reject(open.error);
  });
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode);
      const done = request(transaction.objectStore(STORE));
      transaction.oncomplete = () => resolve(done.result);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    db.close();
  }
}

export async function saveFileHandle(
  id: string,
  handle: FileSystemFileHandle,
): Promise<void> {
  await run("readwrite", (s) => s.put(handle, id));
}

/** Null on a computer where this file was never picked. */
export async function readFileHandle(
  id: string,
): Promise<FileSystemFileHandle | null> {
  const found = await run<unknown>("readonly", (s) => s.get(id));
  return (found as FileSystemFileHandle | undefined) ?? null;
}

/** Forgets every file but `keep`. */
export async function keepFileHandles(keep: string | null): Promise<void> {
  const ids = await run("readonly", (s) => s.getAllKeys());
  for (const id of ids)
    if (id !== keep) await run("readwrite", (s) => s.delete(id));
}
