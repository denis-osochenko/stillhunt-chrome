/** An in-memory `FileSystemFileHandle` with permission, failures and outside edits. */

export type Step =
  "queryPermission" | "getFile" | "read" | "createWritable" | "write" | "close";

export class FakeFileHandle {
  readonly kind = "file";
  permission: PermissionState = "granted";
  /** What `requestPermission` answers. */
  answer: PermissionState = "granted";
  modified = 1000;
  /** Calls of `createWritable`: a tidy load makes none. */
  writables = 0;
  /** Replacements that reached the file. */
  saves = 0;
  /** Runs once a write is staged, before the last look at the file. */
  beforeClose: (() => void) | undefined;
  private readonly failures = new Map<Step, { name: string; left: number }>();

  constructor(
    readonly name: string,
    public bytes: Uint8Array = new Uint8Array(),
  ) {}

  /** The next `times` runs of `step` throw a DOMException of that name. */
  fail(step: Step, name: string, times = 1): void {
    this.failures.set(step, { name, left: times });
  }

  /** Another program saved the file. */
  edit(bytes: Uint8Array): void {
    this.bytes = bytes;
    this.modified += 1;
  }

  private check(step: Step): void {
    const failure = this.failures.get(step);
    if (!failure || failure.left === 0) return;
    failure.left--;
    throw new DOMException(`Simulated ${failure.name}`, failure.name);
  }

  async queryPermission(): Promise<PermissionState> {
    this.check("queryPermission");
    return this.permission;
  }

  async requestPermission(): Promise<PermissionState> {
    this.permission = this.answer;
    return this.permission;
  }

  async getFile(): Promise<File> {
    this.check("getFile");
    const bytes = this.bytes.slice();
    return {
      name: this.name,
      size: bytes.length,
      lastModified: this.modified,
      arrayBuffer: async () => {
        this.check("read");
        return bytes.buffer;
      },
    } as unknown as File;
  }

  async createWritable() {
    this.check("createWritable");
    this.writables++;
    let staged = new Uint8Array();
    return {
      write: async (data: Uint8Array) => {
        this.check("write");
        staged = data.slice();
        this.beforeClose?.();
      },
      close: async () => {
        this.check("close");
        this.saves++;
        this.edit(staged);
      },
      abort: async () => undefined,
    };
  }

  asHandle(): FileSystemFileHandle {
    return this as unknown as FileSystemFileHandle;
  }
}
