// A FileSystemFileHandle in memory: settable permission, an error at any step,
// a hook before close and a log of the calls (excel LLD §9).

export type Step = "getFile" | "read" | "createWritable" | "write" | "close";

export class FakeFileHandle {
  readonly kind = "file";
  bytes: Uint8Array;
  lastModified = 1_000;
  permission: "granted" | "prompt" | "denied" = "granted";
  /** What `requestPermission` answers. */
  answer: "granted" | "denied" = "granted";
  calls: string[] = [];
  writables = { opened: 0, aborted: 0, closed: 0 };
  /** Runs after `write`, before the writer looks at the file again. */
  afterWrite: (() => void) | undefined;
  private failures = new Map<Step, string[]>();

  constructor(
    public name = "Job tracker.xlsx",
    bytes: Uint8Array = new Uint8Array(),
  ) {
    this.bytes = bytes;
  }

  /** The next calls of `step` throw DOMExceptions of these names, one each. */
  fail(step: Step, ...names: string[]): void {
    this.failures.set(step, names);
  }

  /** Another program saves the file. */
  change(bytes: Uint8Array): void {
    this.bytes = bytes;
    this.lastModified += 1000;
  }

  private step(step: Step | string): void {
    this.calls.push(step);
    const name = this.failures.get(step as Step)?.shift();
    if (name !== undefined) throw new DOMException(`fake ${step}`, name);
  }

  async queryPermission(opts?: { mode?: string }): Promise<string> {
    this.calls.push(`queryPermission:${opts?.mode}`);
    return this.permission;
  }

  async requestPermission(): Promise<string> {
    this.calls.push("requestPermission");
    this.permission = this.answer === "granted" ? "granted" : this.permission;
    return this.answer;
  }

  async getFile(): Promise<File> {
    this.step("getFile");
    const bytes = this.bytes.slice();
    const file = {
      name: this.name,
      size: bytes.length,
      lastModified: this.lastModified,
      arrayBuffer: async () => {
        this.step("read");
        return bytes.buffer;
      },
    };
    return file as unknown as File;
  }

  async createWritable(): Promise<FileSystemWritableFileStream> {
    this.step("createWritable");
    this.writables.opened++;
    let pending: Uint8Array = new Uint8Array();
    const writable = {
      write: async (data: Uint8Array) => {
        this.step("write");
        pending = data.slice();
        this.afterWrite?.();
      },
      close: async () => {
        this.step("close");
        this.writables.closed++;
        this.change(pending);
      },
      abort: async () => {
        this.calls.push("abort");
        this.writables.aborted++;
      },
    };
    return writable as unknown as FileSystemWritableFileStream;
  }

  asHandle(): FileSystemFileHandle {
    return this as unknown as FileSystemFileHandle;
  }
}
