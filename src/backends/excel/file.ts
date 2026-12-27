/** The tracker file on the user's computer: reading it whole, replacing it whole (Excel storage HLD §3). */
import { TrackerError } from "@/errors";
import { stampOf } from "../types";
import { fileError } from "./xlsx/problem";

/** What is used of Chrome's reference to a file. */
export type Handle = Pick<
  FileSystemFileHandle,
  "name" | "getFile" | "createWritable"
> & {
  queryPermission(o: { mode: "readwrite" }): Promise<PermissionState>;
};

/** Where the references are kept. */
export interface Handles {
  get(id: string): Promise<Handle | null>;
  move(from: string, to: string): Promise<void>;
  keepOnly(id: string | null): Promise<void>;
}

export interface Content {
  bytes: Uint8Array;
  stamp: string;
}

/** What Chrome reports when the file changed between looking it up and reading it. */
const SWAPPING = ["InvalidStateError", "NotReadableError", "NotFoundError"];
const WAITS_MS = [50, 250];

const nameOf = (e: unknown): string =>
  (e as { name?: string } | null)?.name ?? "";

export class TrackerFile {
  constructor(
    private readonly handles: Handles,
    private readonly id: string,
  ) {}

  private async handle(): Promise<Handle> {
    const handle = await this.handles.get(this.id);
    if (handle === null) throw fileError("FileElsewhere");
    return handle;
  }

  async name(): Promise<string> {
    return (await this.handle()).name;
  }

  /** Fails with `FileAccess` when Chrome does not let the file be changed. Only a click in a page can ask for that. */
  async checkAccess(): Promise<void> {
    const handle = await this.handle();
    if (!(await allowed(handle))) throw fileError("FileAccess");
  }

  async read(): Promise<Content> {
    const handle = await this.handle();
    for (let i = 0; ; i++) {
      try {
        return await contentOf(handle);
      } catch (e) {
        // Another program is just replacing the file: it is there again in a moment.
        const wait = SWAPPING.includes(nameOf(e)) ? WAITS_MS[i] : undefined;
        if (wait === undefined)
          throw await problem(e, handle, "FileUnreadable");
        await new Promise((done) => setTimeout(done, wait));
      }
    }
  }

  /**
   * Swaps in the new content; the old one stays until that has worked. Returns false, with nothing changed, when
   * the file is no longer as `expected` (the stamp it was read with).
   */
  async replace(bytes: Uint8Array, expected: string | null): Promise<boolean> {
    const handle = await this.handle();
    let out: FileSystemWritableFileStream | undefined;
    try {
      out = await handle.createWritable();
      await out.write(bytes as Uint8Array<ArrayBuffer>);
      if (expected !== null && stampOf(await handle.getFile()) !== expected) {
        await out.abort();
        return false;
      }
      await out.close();
      return true;
    } catch (e) {
      await out?.abort().catch(() => {}); // already closed or failed
      throw await problem(e, handle, "FileNotWritable");
    }
  }

  /** The state of the file, for pages to compare; undefined when it cannot be told. */
  async stamp(): Promise<string | undefined> {
    try {
      return stampOf(await (await this.handle()).getFile());
    } catch {
      return undefined;
    }
  }
}

async function allowed(handle: Handle): Promise<boolean> {
  return (await handle.queryPermission({ mode: "readwrite" })) === "granted";
}

async function contentOf(handle: Handle): Promise<Content> {
  const file = await handle.getFile();
  return {
    bytes: new Uint8Array(await file.arrayBuffer()),
    stamp: stampOf(file),
  };
}

/** Chrome's error as one the user is told about. */
async function problem(
  e: unknown,
  handle: Handle,
  other: "FileUnreadable" | "FileNotWritable",
): Promise<TrackerError> {
  if (e instanceof TrackerError) return e;
  console.warn("Could not use the tracker file", e);
  switch (nameOf(e)) {
    case "NotFoundError":
      return fileError("FileMissing");
    case "NotAllowedError":
    case "SecurityError":
      return fileError(
        (await allowed(handle)) ? "FileNotWritable" : "FileAccess",
      );
    case "NoModificationAllowedError":
    case "NotReadableError":
    case "InvalidStateError":
      return fileError("FileBusy");
    default:
      return fileError(other);
  }
}
