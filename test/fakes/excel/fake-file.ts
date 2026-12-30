/** A file on disk behind a handle: bytes in memory, swapped on `close`, with failures on demand. */
import type { TrackerFileHandle } from "@/backends/excel/tracker-file";

export type FileStep =
  "queryPermission" | "getFile" | "read" | "createWritable" | "write" | "close";

const failure = (name: string): DOMException => new DOMException(name, name);

export class FakeFile implements TrackerFileHandle {
  /** null: the file is not there. */
  bytes: Uint8Array<ArrayBuffer> | null;
  permission: PermissionState = "granted";
  /** What `requestPermission` answers and sets. */
  answer: PermissionState = "granted";
  lastModified = 1000;
  /** Times the file was replaced through the handle. */
  saves = 0;
  aborts = 0;
  /** Runs between `write` and the look before `close`. */
  beforeClose: (() => void) | undefined;
  private readonly failures: { step: FileStep; name: string; times: number }[] =
    [];

  constructor(
    bytes: Uint8Array | null,
    readonly name = "tracker.xlsx",
  ) {
    this.bytes = bytes === null ? null : new Uint8Array(bytes);
  }

  /** The next `times` calls of `step` reject with a DOMException of that name. */
  fail(step: FileStep, name: string, times = Infinity): this {
    this.failures.push({ step, name, times });
    return this;
  }

  heal(): this {
    this.failures.length = 0;
    return this;
  }

  /** Another program saves the file. */
  change(bytes: Uint8Array | null): void {
    this.bytes = bytes === null ? null : new Uint8Array(bytes);
    this.lastModified += 1000;
  }

  private step(step: FileStep): void {
    const f = this.failures.find((x) => x.step === step && x.times > 0);
    if (f === undefined) return;
    f.times--;
    throw failure(f.name);
  }

  async queryPermission(): Promise<PermissionState> {
    this.step("queryPermission");
    return this.permission;
  }

  /** One object is one file on disk. */
  async isSameEntry(other: FileSystemHandle): Promise<boolean> {
    return (other as unknown) === this;
  }

  async requestPermission(): Promise<PermissionState> {
    return (this.permission = this.answer);
  }

  async getFile(): Promise<File> {
    this.step("getFile");
    if (this.permission !== "granted") throw failure("NotAllowedError");
    if (this.bytes === null) throw failure("NotFoundError");
    const file = new File([this.bytes], this.name, {
      lastModified: this.lastModified,
    });
    const read = file.arrayBuffer.bind(file);
    file.arrayBuffer = async () => {
      this.step("read");
      return read();
    };
    return file;
  }

  /** Like Chrome, this works for a file that is gone, and `close` makes it anew. */
  async createWritable(): Promise<FileSystemWritableFileStream> {
    this.step("createWritable");
    if (this.permission !== "granted") throw failure("NotAllowedError");
    let next = new Uint8Array(0);
    let open = true;
    const stream = {
      write: async (data: Uint8Array<ArrayBuffer>) => {
        this.step("write");
        next = new Uint8Array(data);
        const hook = this.beforeClose;
        this.beforeClose = undefined;
        hook?.();
      },
      close: async () => {
        this.step("close");
        if (!open) throw failure("InvalidStateError");
        open = false;
        this.saves++;
        this.change(next);
      },
      abort: async () => {
        if (!open) throw failure("InvalidStateError");
        open = false;
        this.aborts++;
      },
    };
    return stream as unknown as FileSystemWritableFileStream;
  }
}
