/** A file on the user's computer and Chrome's reference to it, in memory. */
import type { Handle, Handles } from "@/backends/excel/file";

export class FakeFile implements Handle {
  modified = 1;
  permission: PermissionState = "granted";
  /** Set to make the next call of that method fail, once. */
  readonly failures = new Map<
    "getFile" | "createWritable" | "write" | "close",
    Error
  >();
  /** Runs when new content is written but not swapped in yet. */
  beforeSwap: (() => void) | undefined;
  /** How often the content was replaced by the product. */
  writes = 0;

  constructor(
    public bytes: Uint8Array,
    readonly name = "Jobs.xlsx",
  ) {}

  /** A change made by another program. */
  change(bytes: Uint8Array): void {
    this.bytes = bytes;
    this.modified++;
  }

  private fail(at: "getFile" | "createWritable" | "write" | "close"): void {
    const e = this.failures.get(at);
    this.failures.delete(at);
    if (e) throw e;
  }

  queryPermission = async (): Promise<PermissionState> => this.permission;

  getFile = async (): Promise<File> => {
    this.fail("getFile");
    return new File([this.bytes as Uint8Array<ArrayBuffer>], this.name, {
      lastModified: this.modified,
    });
  };

  createWritable = async (): Promise<FileSystemWritableFileStream> => {
    this.fail("createWritable");
    let next = new Uint8Array();
    const stream = {
      write: async (data: Uint8Array<ArrayBuffer>) => {
        this.fail("write");
        next = data;
        this.beforeSwap?.();
      },
      close: async () => {
        this.fail("close");
        this.change(next);
        this.writes++;
      },
      abort: async () => {},
    };
    return stream as unknown as FileSystemWritableFileStream;
  };
}

/** The store of references, holding `files` by ID. */
export function fakeHandles(
  initial: Record<string, Handle>,
): Handles & { files: Map<string, Handle> } {
  const files = new Map(Object.entries(initial));
  return {
    files,
    get: async (id) => files.get(id) ?? null,
    move: async (from, to) => {
      const file = files.get(from);
      if (file === undefined || from === to) return;
      files.set(to, file);
      files.delete(from);
    },
    keepOnly: async (id) => {
      for (const key of [...files.keys()]) if (key !== id) files.delete(key);
    },
  };
}
