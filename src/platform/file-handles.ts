/**
 * The registry of the user-chosen Excel file handles (PRD §5, HLD §6.2). Chrome
 * keeps no tracker file across restarts, so the extension stores the chosen
 * `FileSystemFileHandle` in IndexedDB and chrome.storage holds only the opaque
 * id. Reading and writing go through the handle alone; the permission questions
 * stay outside, asked by the page in the click (HLD §6.2).
 */

/** The bytes seam over one registered file, the shape the Excel backend expects. */
export interface RegisteredFile {
  /** The file's name, without any folder. */
  readonly name: string;
  read(): Promise<Uint8Array>;
  write(bytes: Uint8Array): Promise<void>;
}

const DB_NAME = "sh-files";
const DB_VERSION = 1;
const STORE = "handles";

interface Entry {
  /** The file's name at registration, a fallback when the handle has none. */
  name: string;
  handle: FileSystemFileHandle;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () =>
      reject(req.error ?? new Error("Could not open the file registry"));
  });
}

function tx<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const transaction = db.transaction(STORE, mode);
        const req = run(transaction.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () =>
          reject(req.error ?? new Error("The file registry failed"));
        transaction.oncomplete = () => db.close();
      }),
  );
}

/** Wraps a handle in the read/write seam; a failed write aborts, never truncates. */
export function toRegisteredFile(
  handle: FileSystemFileHandle,
  fallbackName: string,
): RegisteredFile {
  return {
    get name(): string {
      return handle.name || fallbackName;
    },
    async read(): Promise<Uint8Array> {
      const file = await handle.getFile();
      return new Uint8Array(await file.arrayBuffer());
    },
    async write(bytes: Uint8Array): Promise<void> {
      const writable = await handle.createWritable();
      try {
        await writable.write(new Uint8Array(bytes));
        await writable.close();
      } catch (e) {
        try {
          await writable.abort();
        } catch {
          // The stream is already gone; the original error is the one to report.
        }
        throw e;
      }
    },
  };
}

/** Stores a chosen handle and returns the opaque id chrome.storage keeps. */
export async function registerFile(
  handle: FileSystemFileHandle,
  name: string,
): Promise<string> {
  const id = crypto.randomUUID();
  await tx("readwrite", (store) => store.put({ name, handle }, id));
  return id;
}

/** The registered file behind an id, or undefined when it was forgotten. */
export async function registeredFile(
  id: string,
): Promise<RegisteredFile | undefined> {
  const entry = await tx<Entry | undefined>("readonly", (store) =>
    store.get(id),
  );
  return entry === undefined
    ? undefined
    : toRegisteredFile(entry.handle, entry.name);
}

/** Forgets a file; the extension stops reading and writing it, the file itself is not changed. */
export async function removeRegisteredFile(id: string): Promise<void> {
  await tx("readwrite", (store) => store.delete(id));
}

/**
 * A file handle that answers Chrome's permission questions. The DOM lib's
 * `FileSystemFileHandle` does not declare these yet (PRD §14.3).
 */
export interface PermissionHandle extends FileSystemFileHandle {
  queryPermission(descriptor: {
    mode: "read" | "readwrite";
  }): Promise<PermissionState>;
  requestPermission(descriptor: {
    mode: "read" | "readwrite";
  }): Promise<PermissionState>;
}

/** True when the handle already has read-write access. */
export async function queryReadWrite(
  handle: PermissionHandle,
): Promise<boolean> {
  return (await handle.queryPermission({ mode: "readwrite" })) === "granted";
}

/** Asks for read-write access; the answer survives while the browser lives. */
export async function requestReadWrite(
  handle: PermissionHandle,
): Promise<boolean> {
  return (await handle.requestPermission({ mode: "readwrite" })) === "granted";
}

/** The raw handle behind an id; undefined when the file was forgotten. */
async function handleFor(id: string): Promise<PermissionHandle | undefined> {
  const entry = await tx<Entry | undefined>("readonly", (store) =>
    store.get(id),
  );
  return entry === undefined ? undefined : (entry.handle as PermissionHandle);
}

/** True when the registered file already has read-write access (PRD §7.1). */
export async function queryRegistered(id: string): Promise<boolean> {
  const handle = await handleFor(id);
  return handle === undefined ? false : queryReadWrite(handle);
}

/**
 * Asks for read-write access on the registered file, in the page's click
 * (PRD §7.1); the answer survives while the browser lives.
 */
export async function requestRegistered(id: string): Promise<boolean> {
  const handle = await handleFor(id);
  return handle === undefined ? false : requestReadWrite(handle);
}
