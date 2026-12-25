/** The local file behind an Excel tracker (excel HLD §5): reads, stamps and writes through a file handle. */
import { TrackerError } from "@/errors";
import { fileError } from "./errors";

export type FilePermission = "granted" | "denied" | "prompt";

/** The part of a file system handle the extension uses; Chrome's FileSystemFileHandle satisfies it. */
export interface FileHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Uint8Array): Promise<void>;
    close(): Promise<void>;
    abort(reason?: unknown): Promise<void>;
  }>;
  queryPermission?(d: { mode: "read" | "readwrite" }): Promise<FilePermission>;
  requestPermission?(d: {
    mode: "read" | "readwrite";
  }): Promise<FilePermission>;
}

/** Finds the handle of a tracker's file by its id. */
export interface FileStore {
  get(id: string): Promise<FileHandle | null>;
  retain(id: string | null): Promise<void>;
}

/** The DOMException name of a thrown value; "" when it has none. */
function nameOf(e: unknown): string {
  const name = (e as { name?: unknown } | null | undefined)?.name;
  return typeof name === "string" ? name : "";
}

/** A handle without queryPermission cannot be asked: it counts as granted. */
async function granted(handle: FileHandle): Promise<boolean> {
  if (!handle.queryPermission) return true;
  return (await handle.queryPermission({ mode: "readwrite" })) === "granted";
}

/** `lastModified:size`: changes whenever the file is replaced (excel HLD §5). */
function stampOf(file: File): string {
  return `${file.lastModified}:${file.size}`;
}

/** A lock (a sync client or a scanner holds the file for a moment) is waited out: four tries in all (excel HLD §5.1). */
const LOCK_WAITS = [100, 300, 600];

/** A DOMException that means a short lock on the file. */
function isLock(e: unknown): boolean {
  const name = nameOf(e);
  return name === "NoModificationAllowedError" || name === "NotReadableError";
}

/** Maps a Chrome file error to the file reason (excel HLD §5.1); `otherwise` is the fallback. */
async function mapError(
  e: unknown,
  handle: FileHandle,
  otherwise: "FileUnreadable" | "FileReadOnly",
): Promise<TrackerError> {
  // A file error already mapped (a stamp read inside write) keeps its code.
  if (e instanceof TrackerError) return e;
  switch (nameOf(e)) {
    case "NotFoundError":
      return fileError("FileMissing");
    case "NoModificationAllowedError":
    case "NotReadableError":
      return fileError("FileLocked");
    case "NotAllowedError":
      return fileError((await granted(handle)) ? otherwise : "FileAccess");
    default:
      return fileError(otherwise);
  }
}

/** Options of a TrackerFile; `wait` is injected so that tests do not wait real time. */
export interface TrackerFileOptions {
  wait?: (ms: number) => Promise<void>;
}

/** One tracker file. `write` refuses to replace a file that changed since the last `read`. */
export class TrackerFile {
  private readonly store: FileStore;
  private readonly id: string;
  private readonly wait: (ms: number) => Promise<void>;
  private stamp: string | undefined;

  constructor(store: FileStore, id: string, opts: TrackerFileOptions = {}) {
    this.store = store;
    this.id = id;
    this.wait =
      opts.wait ?? ((ms) => new Promise((done) => setTimeout(done, ms)));
  }

  /** The stamp of the file the last `read` or successful `write` saw. */
  get lastStamp(): string | undefined {
    return this.stamp;
  }

  async name(): Promise<string> {
    return (await this.handle()).name;
  }

  async read(): Promise<Uint8Array> {
    const handle = await this.handle();
    await this.checkAccess(handle);
    return this.attempts(handle, "FileUnreadable", async () => {
      const file = await handle.getFile();
      const bytes = new Uint8Array(await file.arrayBuffer());
      this.stamp = stampOf(file);
      return bytes;
    });
  }

  async currentStamp(): Promise<string> {
    const handle = await this.handle();
    await this.checkAccess(handle);
    return stampOf(await this.fileOf(handle, "FileUnreadable"));
  }

  /** Replaces the file only when it is still the one last read (excel HLD §5); false leaves it alone. */
  async write(bytes: Uint8Array): Promise<boolean> {
    const handle = await this.handle();
    await this.checkAccess(handle);
    return this.attempts(handle, "FileReadOnly", () =>
      this.writeOnce(handle, bytes),
    );
  }

  /** One write: the stamp is checked again on every attempt, so a file that changed meanwhile is never overwritten. */
  private async writeOnce(
    handle: FileHandle,
    bytes: Uint8Array,
  ): Promise<boolean> {
    if (!(await this.unchanged(handle))) return false;
    const writer = await handle.createWritable();
    // Another program may save while the bytes go into the temporary file: checked again before close.
    let changed = false;
    try {
      await writer.write(bytes);
      changed = !(await this.unchanged(handle));
      if (!changed) await writer.close();
    } catch (e) {
      // Chrome swaps the file in only on close: an abort leaves the old file as it was.
      await writer.abort(e).catch(() => {});
      throw e;
    }
    if (changed) {
      await writer.abort().catch(() => {});
      return false;
    }
    // The bytes are saved: a stamp that cannot be read now is left for the next check to read.
    try {
      this.stamp = stampOf(await handle.getFile());
    } catch {
      this.stamp = undefined;
    }
    return true;
  }

  private async handle(): Promise<FileHandle> {
    const handle = await this.store.get(this.id);
    if (handle === null) throw fileError("FileNotHere");
    return handle;
  }

  /**
   * Runs one attempt again after a short lock, with a fresh getFile or createWritable
   * each time; any other error, or the last lock, is mapped to its file reason.
   */
  private async attempts<T>(
    handle: FileHandle,
    otherwise: "FileUnreadable" | "FileReadOnly",
    run: () => Promise<T>,
  ): Promise<T> {
    for (let i = 0; ; i++) {
      try {
        return await run();
      } catch (e) {
        const wait = LOCK_WAITS[i];
        if (!isLock(e) || wait === undefined) {
          throw await mapError(e, handle, otherwise);
        }
        await this.wait(wait);
      }
    }
  }

  private async unchanged(handle: FileHandle): Promise<boolean> {
    return stampOf(await handle.getFile()) === this.stamp;
  }

  private async checkAccess(handle: FileHandle): Promise<void> {
    if (!(await granted(handle))) throw fileError("FileAccess");
  }

  private async fileOf(
    handle: FileHandle,
    otherwise: "FileUnreadable" | "FileReadOnly",
  ): Promise<File> {
    try {
      return await handle.getFile();
    } catch (e) {
      throw await mapError(e, handle, otherwise);
    }
  }
}
