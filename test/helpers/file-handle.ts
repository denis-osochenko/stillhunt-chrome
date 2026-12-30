/** An in-memory stand-in for a FileSystemFileHandle: contents, permission and failures are set by the test. */
import type { FileHandle } from "@/backends/excel/file-store";

export class FakeFile implements FileHandle {
  bytes: Uint8Array<ArrayBuffer>;
  permission: { read: PermissionState; readwrite: PermissionState } = {
    read: "granted",
    readwrite: "granted",
  };
  /** Finished writes. */
  writes = 0;
  /** Calls of getFile. */
  reads = 0;
  /** Runs once, right after the next getFile: another program is quick. */
  afterRead: (() => void) | undefined;
  private modified = 1000;
  private failures: { on: "read" | "write" | "close"; error: Error }[] = [];

  constructor(
    readonly name = "Job tracker 2026-12.xlsx",
    bytes: Uint8Array<ArrayBuffer> = new Uint8Array(),
  ) {
    this.bytes = bytes;
  }

  /** A change by another program. */
  set(bytes: Uint8Array<ArrayBuffer>): void {
    this.bytes = bytes;
    this.modified += 1000;
  }

  failNext(on: "read" | "write" | "close", name: string): void {
    this.failures.push({ on, error: new DOMException(`Fake ${name}`, name) });
  }

  private fail(on: "read" | "write" | "close"): void {
    const i = this.failures.findIndex((f) => f.on === on);
    if (i >= 0) throw (this.failures.splice(i, 1)[0] as { error: Error }).error;
  }

  async queryPermission(d: {
    mode: "read" | "readwrite";
  }): Promise<PermissionState> {
    return this.permission[d.mode];
  }

  async getFile(): Promise<File> {
    this.reads++;
    this.fail("read");
    const file = new File([this.bytes], this.name, {
      lastModified: this.modified,
    });
    const then = this.afterRead;
    this.afterRead = undefined;
    then?.();
    return file;
  }

  async createWritable() {
    let next: Uint8Array<ArrayBuffer> = new Uint8Array();
    return {
      write: async (data: Uint8Array<ArrayBuffer>) => {
        this.fail("write");
        next = data;
      },
      close: async () => {
        this.fail("close");
        this.set(next);
        this.writes++;
      },
      abort: async () => {},
    };
  }
}
