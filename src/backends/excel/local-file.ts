/** The one file on disk, through the handle Chrome gives for it (Excel PRD §7, §14.3). */
import { TrackerError } from "@/errors";

type Permission = "granted" | "denied" | "prompt";

/** The part of `FileSystemFileHandle` we use; the permission calls are missing from the DOM types. */
export interface FileHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: BufferSource): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
  queryPermission(opts: { mode: "read" | "readwrite" }): Promise<Permission>;
  requestPermission(opts: { mode: "read" | "readwrite" }): Promise<Permission>;
}

const problem = (reason: string): TrackerError =>
  new TrackerError("FileProblem", reason);

const MISSING = "it was moved, renamed or deleted";
const BUSY = "another program is using it";
const UNCHANGEABLE = "it can't be changed";

export const noAccess = (): TrackerError =>
  new TrackerError("FileAccess", "Chrome needs your permission for this file.");

/** The file kept changing while a save was prepared. */
export const fileBusy = (): TrackerError => problem(BUSY);

/** Tells one version of the file from another without reading it. */
export const stampOf = (f: { lastModified: number; size: number }): string =>
  `${f.lastModified}-${f.size}`;

const errorName = (e: unknown): string =>
  typeof e === "object" && e !== null && "name" in e ? String(e.name) : "";

export class LocalFile {
  constructor(
    private readonly handle: FileHandle,
    /** `read` is enough to look at a file that is not the tracker yet. */
    private readonly mode: "read" | "readwrite" = "readwrite",
  ) {}

  get name(): string {
    return this.handle.name;
  }

  private async granted(): Promise<boolean> {
    return (
      (await this.handle.queryPermission({ mode: this.mode })) === "granted"
    );
  }

  private async reason(e: unknown, writing: boolean): Promise<TrackerError> {
    switch (errorName(e)) {
      case "NotFoundError":
        return problem(MISSING);
      case "NotAllowedError":
        // Access can go between the check and the call.
        if (!(await this.granted())) return noAccess();
        return problem(writing ? UNCHANGEABLE : BUSY);
      case "NoModificationAllowedError":
      case "InvalidStateError":
      case "NotReadableError":
      case "AbortError":
        return problem(BUSY);
      default:
        return problem(writing ? UNCHANGEABLE : BUSY);
    }
  }

  /** The file's version; throws the reason when it cannot be reached. */
  async stamp(): Promise<string> {
    if (!(await this.granted())) throw noAccess();
    try {
      return stampOf(await this.handle.getFile());
    } catch (e) {
      throw await this.reason(e, false);
    }
  }

  async read(): Promise<{ bytes: Uint8Array; stamp: string }> {
    if (!(await this.granted())) throw noAccess();
    for (let attempt = 0; ; attempt++)
      try {
        const file = await this.handle.getFile();
        const bytes = new Uint8Array(await file.arrayBuffer());
        return { bytes, stamp: stampOf(file) };
      } catch (e) {
        // NotReadableError: the file changed after getFile, or is locked. One more look tells.
        if (attempt === 0 && errorName(e) === "NotReadableError") continue;
        throw await this.reason(e, false);
      }
  }

  /**
   * Replaces the whole file: Chrome writes a copy and swaps it in on close, so
   * a failure leaves the old file. Returns the new stamp, or null (nothing
   * written) when the file is no longer the version `expected`.
   */
  async write(
    bytes: Uint8Array,
    expected: string | null,
  ): Promise<string | null> {
    if (!(await this.granted())) throw noAccess();
    try {
      const out = await this.handle.createWritable();
      try {
        await out.write(bytes as Uint8Array<ArrayBuffer>);
        // Checked as late as possible: only the swap itself is left.
        if (
          expected !== null &&
          stampOf(await this.handle.getFile()) !== expected
        ) {
          await out.abort();
          return null;
        }
        await out.close();
      } catch (e) {
        await out.abort().catch(() => undefined); // drop the copy; the first error counts
        throw e;
      }
      return stampOf(await this.handle.getFile());
    } catch (e) {
      throw await this.reason(e, true);
    }
  }
}
