/**
 * Excel HLD §1, §4: tracker files on this computer. Handles live in IndexedDB,
 * shared by the extension's pages and its worker; the dialogs and the access
 * question run in a page, on a click.
 */

/** A file the user picked; `id` finds its handle. */
export interface PickedLocalFile {
  id: string;
  /** The full file name, with `.xlsx`. */
  name: string;
}

/** What pages can do with local files. */
export interface FileServices {
  /** Whether this browser lets extensions open files (PRD §4.1). */
  supported(): boolean;
  /** The save dialog; call it first in the click. Null when it was closed. */
  pickNew(suggestedName: string): Promise<PickedLocalFile | null>;
  /** The open dialog; call it first in the click. Null when it was closed. */
  pickExisting(): Promise<PickedLocalFile | null>;
  /** Makes the file picked as `id` the one `known` stands for (Excel HLD §4). */
  adopt(id: string, known: string): Promise<void>;
  /** Reads the handle ahead of a click, so that the click can ask at once. */
  prepare(id: string): Promise<void>;
  /** Asks Chrome for read and write access when it is missing; false when refused. Call it first in the click. */
  requestAccess(id: string): Promise<boolean>;
  /** What the file looks like now; differs from the snapshot's `fileStamp` when it must be read again. */
  stamp(id: string): Promise<string>;
}

/** Chromium's file system API, which the DOM typings lack. */
export interface LocalFileHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Uint8Array): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
  queryPermission(o: { mode: "read" | "readwrite" }): Promise<PermissionState>;
  requestPermission(o: {
    mode: "read" | "readwrite";
  }): Promise<PermissionState>;
}

/** Handles by file id. */
export interface HandleStore {
  get(id: string): Promise<LocalFileHandle | undefined>;
  put(id: string, handle: LocalFileHandle): Promise<void>;
  /** Drops every handle but `id`'s (null: all). */
  keepOnly(id: string | null): Promise<void>;
}

const DB = "sh-files";
const STORE = "handles";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB failed"));
  });
}

/** Runs one transaction and resolves with the request's result once it is committed. */
async function inStore<T>(
  mode: IDBTransactionMode,
  run: (s: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = run(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req.result);
      tx.onerror = tx.onabort = () =>
        reject(tx.error ?? new Error("IndexedDB failed"));
    });
  } finally {
    db.close();
  }
}

/** The handles of this browser profile, in IndexedDB. */
export function indexedDbHandles(): HandleStore {
  return {
    get: (id) =>
      inStore<LocalFileHandle | undefined>("readonly", (s) => s.get(id)),
    async put(id, handle) {
      await inStore("readwrite", (s) => s.put(handle, id));
    },
    async keepOnly(id) {
      const keys = await inStore("readonly", (s) => s.getAllKeys());
      for (const k of keys)
        if (k !== id) await inStore("readwrite", (s) => s.delete(k));
    },
  };
}

/** The stamp of a file that can be read: it changes with every save by any program. */
export const stampOfFile = (f: Pick<File, "lastModified" | "size">): string =>
  `${f.lastModified}-${f.size}`;

const READ_WRITE = { mode: "readwrite" } as const;
const XLSX_TYPES = [
  {
    description: "Excel file",
    accept: {
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
        ".xlsx",
      ],
    },
  },
];

interface PickerWindow {
  showSaveFilePicker?: (o: object) => Promise<LocalFileHandle>;
  showOpenFilePicker?: (o: object) => Promise<LocalFileHandle[]>;
}

const errorName = (e: unknown): string =>
  String((e as { name?: unknown } | null)?.name ?? "Error");

/** Characters no operating system accepts in a file name. */
const UNSAFE = /[\\/:*?"<>|\u0000-\u001f]+/g;

/**
 * The page side of local files. The dialogs are looked up at the click, so a
 * browser without them reads as unsupported (PRD §14.3).
 */
export function browserFiles(
  store: HandleStore = indexedDbHandles(),
  win: () => PickerWindow = () => globalThis as PickerWindow,
): FileServices {
  const ready = new Map<string, LocalFileHandle>();
  const handleOf = async (id: string): Promise<LocalFileHandle | undefined> => {
    const known = ready.get(id);
    if (known) return known;
    const h = await store.get(id);
    if (h) ready.set(id, h);
    return h;
  };

  /** Null when the user closed the dialog. */
  async function pick(
    dialog: () => Promise<LocalFileHandle | undefined>,
  ): Promise<PickedLocalFile | null> {
    let handle: LocalFileHandle | undefined;
    try {
      handle = await dialog();
    } catch (e) {
      if (errorName(e) === "AbortError") return null;
      throw e;
    }
    if (!handle) return null;
    const id = globalThis.crypto.randomUUID();
    await store.put(id, handle);
    ready.set(id, handle);
    return { id, name: handle.name };
  }

  return {
    supported: () =>
      typeof win().showSaveFilePicker === "function" &&
      typeof win().showOpenFilePicker === "function",
    pickNew: (suggestedName) =>
      pick(async () =>
        win().showSaveFilePicker?.({
          suggestedName: suggestedName.replace(UNSAFE, "-"),
          types: XLSX_TYPES,
          excludeAcceptAllOption: true,
        }),
      ),
    pickExisting: () =>
      pick(
        async () =>
          (
            await win().showOpenFilePicker?.({
              types: XLSX_TYPES,
              excludeAcceptAllOption: true,
              multiple: false,
            })
          )?.[0],
      ),
    async adopt(id, known) {
      const handle = await handleOf(id);
      if (!handle) return;
      await store.put(known, handle);
      ready.set(known, handle);
    },
    async prepare(id) {
      await handleOf(id);
    },
    async requestAccess(id) {
      try {
        const handle = ready.get(id) ?? (await handleOf(id));
        if (!handle) return false;
        if ((await handle.queryPermission(READ_WRITE)) === "granted")
          return true;
        return (await handle.requestPermission(READ_WRITE)) === "granted";
      } catch (e) {
        // Chrome refuses the question itself without a recent click.
        console.warn("Could not ask for access to the file", e);
        return false;
      }
    },
    async stamp(id) {
      try {
        const handle = await handleOf(id);
        if (!handle) return "!gone";
        const state = await handle.queryPermission(READ_WRITE);
        if (state !== "granted") return `!${state}`;
        return stampOfFile(await handle.getFile());
      } catch (e) {
        return `!${errorName(e)}`;
      }
    },
  };
}
