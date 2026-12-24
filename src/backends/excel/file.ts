/** One local file behind a stored handle: stamps, reading, replacing and what failures mean (excel LLD §5, §7). */
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";

/** Where pages keep file handles for the worker (excel LLD §4.1). */
export interface HandleStore {
  get(id: string): Promise<FileSystemFileHandle | null>;
  put(id: string, handle: FileSystemFileHandle): Promise<void>;
  remove(id: string): Promise<void>;
  keepOnly(id: string | null): Promise<void>;
}

/** The permission methods, which the DOM types leave out. */
type Permissions = {
  queryPermission(d: { mode: "readwrite" }): Promise<PermissionState>;
};

export const MOVED = "it was moved, renamed or deleted";
export const BUSY = "another program is using it";
export const UNCHANGEABLE = "it can't be changed";
export const UNREADABLE = "it isn't a readable Excel file";
export const NO_COLUMNS = "it has no “Company” and “Title” columns";
export const holds = (what: string): string =>
  `it contains ${what}, which ${PRODUCT_NAME} can't keep safely`;

export const fileProblem = (name: string, reason: string): TrackerError =>
  new TrackerError("FileProblem", `Can't use “${name}”: ${reason}.`);

export const noAccess = (name: string): TrackerError =>
  new TrackerError(
    "FileAccess",
    `Allow access to “${name}” to see the latest copy and make changes.`,
  );

export const notHere = (name: string): TrackerError =>
  new TrackerError(
    "FileNotHere",
    `Your tracker is the Excel file “${name}”. Open it on this computer.`,
  );

export const stampOf = (f: File): string => `${f.lastModified}:${f.size}`;

const errorName = (e: unknown): string =>
  typeof e === "object" && e !== null
    ? String((e as { name?: unknown }).name)
    : "";

async function granted(handle: FileSystemFileHandle): Promise<boolean> {
  const h = handle as unknown as Permissions;
  return (await h.queryPermission({ mode: "readwrite" })) === "granted";
}

/** "no-access", "missing", "unreadable" or the file's stamp; never throws. */
export async function probeHandle(
  handle: FileSystemFileHandle,
): Promise<string> {
  try {
    if (!(await granted(handle))) return "no-access";
    return stampOf(await handle.getFile());
  } catch (e) {
    return errorName(e) === "NotFoundError" ? "missing" : "unreadable";
  }
}

export interface FileBytes {
  handle: FileSystemFileHandle;
  bytes: Uint8Array;
  stamp: string;
}

export class FileSource {
  constructor(
    private readonly handles: HandleStore,
    private readonly id: string,
    readonly name: string,
  ) {}

  /** A failed step as the tracker's error. */
  private async failure(
    e: unknown,
    handle: FileSystemFileHandle,
  ): Promise<TrackerError> {
    if (e instanceof TrackerError) return e;
    const kind = errorName(e);
    if (kind === "NotFoundError") return fileProblem(this.name, MOVED);
    if (kind === "NotReadableError") return fileProblem(this.name, BUSY);
    if (kind === "NoModificationAllowedError" || kind === "InvalidStateError")
      return fileProblem(this.name, BUSY);
    if (
      kind === "NotAllowedError" &&
      !(await granted(handle).catch(() => false))
    )
      return noAccess(this.name);
    return fileProblem(this.name, UNCHANGEABLE);
  }

  /** The stored handle, with access checked. The worker never asks for it. */
  async open(): Promise<FileSystemFileHandle> {
    const handle = await this.handles.get(this.id);
    if (handle === null) throw notHere(this.name);
    let ok: boolean;
    try {
      ok = await granted(handle);
    } catch (e) {
      throw await this.failure(e, handle);
    }
    if (!ok) throw noAccess(this.name);
    return handle;
  }

  async read(): Promise<FileBytes> {
    const handle = await this.open();
    for (let attempt = 1; ; attempt++) {
      try {
        const file = await handle.getFile();
        const bytes = new Uint8Array(await file.arrayBuffer());
        return { handle, bytes, stamp: stampOf(file) };
      } catch (e) {
        // The file changed between getFile and the read: look again.
        if (errorName(e) === "NotReadableError" && attempt < 3) continue;
        throw await this.failure(e, handle);
      }
    }
  }

  /**
   * Replaces the file whole or not at all. False, with the file untouched, when
   * it no longer is the one `stamp` was read from.
   */
  async replace(
    handle: FileSystemFileHandle,
    bytes: Uint8Array,
    stamp?: string,
  ): Promise<string | false> {
    let writable: FileSystemWritableFileStream | undefined;
    try {
      writable = await handle.createWritable();
      await writable.write(bytes as Uint8Array<ArrayBuffer>);
      if (stamp !== undefined && stampOf(await handle.getFile()) !== stamp) {
        await writable.abort();
        return false;
      }
      await writable.close();
      return stampOf(await handle.getFile());
    } catch (e) {
      await writable?.abort().catch(() => undefined);
      throw await this.failure(e, handle);
    }
  }

  async probe(): Promise<string> {
    try {
      const handle = await this.handles.get(this.id);
      return handle === null ? "missing" : await probeHandle(handle);
    } catch {
      return "unreadable";
    }
  }
}
