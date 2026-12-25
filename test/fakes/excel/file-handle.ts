import type { LocalFileHandle } from "@/platform/local-file";

const error = (name: string): DOMException => new DOMException(name, name);

type Step = "getFile" | "createWritable" | "write" | "close";

/** A file on disk as Chromium's handle shows it: writing replaces it only at `close`. */
export class FakeFileHandle implements LocalFileHandle {
  permission: PermissionState = "granted";
  /** Chrome gives reading with the open dialog, writing only on a second question. */
  readPermission: PermissionState = "granted";
  /** How often the file was replaced through this handle. */
  writes = 0;
  aborted = 0;
  private time = 1000;
  private readonly failing = new Map<Step, string>();

  constructor(
    readonly name: string,
    public bytes: Uint8Array = new Uint8Array(),
  ) {}

  /** The next calls of `step` fail with the DOMException `name`; null ends it. */
  fail(step: Step, name: string | null): void {
    if (name === null) this.failing.delete(step);
    else this.failing.set(step, name);
  }

  private check(step: Step): void {
    const name = this.failing.get(step);
    if (name !== undefined) throw error(name);
  }

  /** Another program saves the file. */
  changeOutside(bytes: Uint8Array): void {
    this.bytes = bytes;
    this.time += 1000;
  }

  /** Runs once while a save is under way, before it checks the file again. */
  duringSave: (() => void) | null = null;
  /** Runs once when a save has replaced the file. */
  afterClose: (() => void) | null = null;

  async getFile(): Promise<File> {
    this.check("getFile");
    return new File([new Uint8Array(this.bytes)], this.name, {
      lastModified: this.time,
    });
  }

  async createWritable() {
    this.check("createWritable");
    if (this.permission !== "granted") throw error("NotAllowedError");
    let next = new Uint8Array();
    return {
      write: async (data: Uint8Array) => {
        this.check("write");
        next = new Uint8Array(data);
        const hook = this.duringSave;
        this.duringSave = null;
        hook?.();
      },
      close: async () => {
        this.check("close");
        this.changeOutside(next);
        this.writes++;
        this.afterClose?.();
        this.afterClose = null;
      },
      abort: async () => {
        this.aborted++;
      },
    };
  }

  async queryPermission({ mode }: { mode: "read" | "readwrite" }) {
    return mode === "read" ? this.readPermission : this.permission;
  }

  async requestPermission() {
    return this.permission;
  }
}
