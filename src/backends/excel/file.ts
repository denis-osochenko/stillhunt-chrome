/** The write cycle of excel HLD §2 on one file: read, look again, replace whole, read back. */
import { fileProblem, TrackerError } from "@/errors";

/** The part of FileSystemFileHandle in use (Excel storage PRD §14.3). */
export interface FileHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<FileWriter>;
  queryPermission(d: { mode: "read" | "readwrite" }): Promise<PermissionState>;
}

export interface FileWriter {
  write(data: Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

export interface FileRead {
  bytes: Uint8Array<ArrayBuffer>;
  /** `<lastModified>:<size>` (excel LLD §3). */
  stamp: string;
}

const nameOf = (e: unknown): string =>
  (e as { name?: string } | null)?.name ?? "";

export function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

export class TrackerFile {
  /** `handle` answers null when this browser never opened the file. */
  constructor(private readonly handle: () => Promise<FileHandle | null>) {}

  /** The picked handle, once access is granted; throws FileElsewhere or FileAccess. */
  private async granted(mode: "read" | "readwrite"): Promise<FileHandle> {
    const h = await this.handle();
    if (h === null)
      throw new TrackerError(
        "FileElsewhere",
        "The tracker file was not opened in this browser yet.",
      );
    if ((await h.queryPermission({ mode })) !== "granted")
      throw new TrackerError("FileAccess", "Chrome needs your OK to use it.");
    return h;
  }

  /** The browser's error as the state the user is shown (excel LLD §3). */
  private async explain(
    h: FileHandle,
    e: unknown,
    writing: boolean,
  ): Promise<TrackerError> {
    if (e instanceof TrackerError) return e;
    switch (nameOf(e)) {
      case "NotFoundError":
        return fileProblem("missing");
      case "NotAllowedError": {
        const state = await h
          .queryPermission({ mode: "readwrite" })
          .catch(() => "prompt");
        return state === "granted"
          ? fileProblem("unwritable")
          : new TrackerError("FileAccess", "Chrome needs your OK to use it.");
      }
      case "NoModificationAllowedError":
      case "InvalidStateError":
      case "NotReadableError":
        return fileProblem("busy");
      default:
        return fileProblem(writing ? "unwritable" : "unreadable");
    }
  }

  private async take(h: FileHandle): Promise<FileRead> {
    const once = async (): Promise<FileRead> => {
      const file = await h.getFile();
      const bytes = new Uint8Array(await file.arrayBuffer());
      return { bytes, stamp: `${file.lastModified}:${file.size}` };
    };
    try {
      return await once();
    } catch (e) {
      // The file was replaced between the two calls: the next look sees the new one.
      if (nameOf(e) === "NotReadableError") return once();
      throw e;
    }
  }

  async read(mode: "read" | "readwrite" = "readwrite"): Promise<FileRead> {
    const h = await this.granted(mode);
    try {
      return await this.take(h);
    } catch (e) {
      throw await this.explain(h, e, false);
    }
  }

  /**
   * Replaces the whole file, unless it no longer holds `base`. Answers the
   * new stamp, or null when the file had changed and nothing was written. Throws only when the file does not hold
   * `next` (excel HLD §3 X5, X6).
   */
  async replace(
    base: Uint8Array,
    next: Uint8Array<ArrayBuffer>,
  ): Promise<string | null> {
    const h = await this.granted("readwrite");
    let writer: FileWriter | undefined;
    let failure: unknown;
    try {
      writer = await h.createWritable();
      await writer.write(next);
      // The last look, as late as it can be: closing puts the new content in place.
      if (!sameBytes((await this.take(h)).bytes, base)) {
        await writer.abort();
        return null;
      }
    } catch (e) {
      await writer?.abort().catch(() => undefined);
      throw await this.explain(h, e, true);
    }
    try {
      await writer.close();
    } catch (e) {
      failure = e;
    }
    // Closing may fail although the file was replaced, and the other way round.
    const now = await this.take(h).catch(() => null);
    if (now !== null && sameBytes(now.bytes, next)) return now.stamp;
    if (failure !== undefined) throw await this.explain(h, failure, true);
    // Saved, but the file cannot be looked at; the next read says why.
    if (now === null) return "";
    throw fileProblem("busy"); // another program replaced it at once
  }
}
