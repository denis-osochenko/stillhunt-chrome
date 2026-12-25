// Reads and replaces the tracker file through its handle (Excel HLD §5, §6).
import { TrackerError } from "@/errors";
import {
  accessFailure,
  accessNeeded,
  fileProblem,
  notHere,
  REASONS,
} from "./problems";

/** The part of Chromium's file handle this backend uses. */
export interface FileHandle {
  readonly name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Uint8Array): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
  queryPermission(o: { mode: "read" | "readwrite" }): Promise<PermissionState>;
}

/** Handles by file id; the platform keeps them in IndexedDB. */
export interface FileHandles {
  get(id: string): Promise<FileHandle | undefined>;
  keepOnly(id: string | null): Promise<void>;
}

/** What the file was when it was read. */
export interface FileCopy {
  bytes: Uint8Array;
  stamp: string;
}

/** Changes with every save by any program; pages compute the same one (`stampOfFile` of the platform). */
const stampOf = (f: File): string => `${f.lastModified}-${f.size}`;

export class TrackerFile {
  constructor(
    private readonly handles: FileHandles,
    private readonly id: string,
    /** The name to use as long as the handle is unknown. */
    private readonly fallbackName = "",
  ) {}

  private async handle(mode: "read" | "readwrite"): Promise<FileHandle> {
    const handle = this.id ? await this.handles.get(this.id) : undefined;
    if (!handle) throw notHere(this.fallbackName);
    if ((await handle.queryPermission({ mode })) !== "granted")
      throw accessNeeded(handle.name);
    return handle;
  }

  /** The file's own name, once a handle is known. */
  async name(): Promise<string> {
    const handle = this.id ? await this.handles.get(this.id) : undefined;
    return handle?.name ?? this.fallbackName;
  }

  async read(mode: "read" | "readwrite" = "readwrite"): Promise<FileCopy> {
    const handle = await this.handle(mode);
    const once = async (): Promise<FileCopy> => {
      const file = await handle.getFile();
      return {
        bytes: new Uint8Array(await file.arrayBuffer()),
        stamp: stampOf(file),
      };
    };
    try {
      return await once().catch((e: unknown) => {
        // The file was replaced between the two calls: the second try sees the new one.
        if ((e as { name?: unknown } | null)?.name === "NotReadableError")
          return once();
        throw e;
      });
    } catch (e) {
      throw accessFailure(handle.name, e, false);
    }
  }

  /**
   * Replaces the whole file in one step, unless it is no longer the copy that
   * was read (`stamp`; null: whatever it is). Returns the new stamp, or null
   * when it had changed: then nothing was written.
   */
  async replace(
    bytes: Uint8Array,
    stamp: string | null,
  ): Promise<string | null> {
    const handle = await this.handle("readwrite");
    try {
      const writer = await handle.createWritable();
      try {
        await writer.write(bytes);
        // As late as possible: only `close` touches the file.
        if (stamp !== null && stampOf(await handle.getFile()) !== stamp) {
          await writer.abort();
          return null;
        }
      } catch (e) {
        await writer.abort().catch(() => undefined);
        throw e;
      }
      await writer.close();
      // The file is saved, whatever happens to it now; the next read tells.
      return await handle.getFile().then(stampOf, () => "");
    } catch (e) {
      throw accessFailure(handle.name, e, true);
    }
  }

  /** Every save met a newer copy of the file. */
  async busy(): Promise<TrackerError> {
    return fileProblem(await this.name(), REASONS.busy);
  }
}
