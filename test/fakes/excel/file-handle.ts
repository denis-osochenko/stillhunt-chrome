/** A file on the user's disk and the handle Chrome gives for it: contents, access and failures under the test's control. */
import type { FileHandle } from "@/backends/excel/local-file";

export class FakeDisk {
  bytes: Uint8Array;
  modified = 1_000;
  /** Finished saves. */
  writes = 0;
  reads = 0;
  permission: "granted" | "prompt" | "denied" = "granted";
  /** What the user answers when Chrome asks. */
  answer: "granted" | "denied" = "granted";
  asked = 0;
  /** A DOMException name thrown by the next calls of that step, until removed. */
  fail: Partial<
    Record<"getFile" | "read" | "createWritable" | "close", string>
  > = {};
  /** Runs once, just before the next save swaps the new file in. */
  beforeSave: (() => void) | undefined;

  constructor(
    bytes: Uint8Array = new Uint8Array(),
    readonly name = "Job tracker 2026-12.xlsx",
  ) {
    this.bytes = bytes;
  }

  /** Another program saves the file. */
  replace(bytes: Uint8Array): void {
    this.bytes = bytes;
    this.modified += 10;
  }

  private check(step: keyof FakeDisk["fail"]): void {
    const name = this.fail[step];
    if (name !== undefined) throw new DOMException(name, name);
  }

  readonly handle: FileHandle = ((): FileHandle => {
    // eslint-disable-next-line @typescript-eslint/no-this-alias
    const disk = this;
    return {
      get name() {
        return disk.name;
      },
      async getFile() {
        if (disk.permission !== "granted")
          throw new DOMException("no access", "NotAllowedError");
        disk.check("getFile");
        const bytes = disk.bytes;
        return {
          lastModified: disk.modified,
          size: bytes.length,
          arrayBuffer: async () => {
            disk.check("read");
            disk.reads++;
            return bytes.slice().buffer;
          },
        } as unknown as File;
      },
      async createWritable() {
        disk.check("createWritable");
        let next = new Uint8Array();
        return {
          write: async (data) => {
            next = new Uint8Array(
              data as unknown as ArrayBufferView<ArrayBuffer> as Uint8Array<ArrayBuffer>,
            );
            disk.beforeSave?.();
            disk.beforeSave = undefined;
          },
          close: async () => {
            disk.check("close");
            disk.replace(next);
            disk.writes++;
          },
          abort: async () => undefined,
        };
      },
      queryPermission: async () => disk.permission,
      requestPermission: async () => {
        disk.asked++;
        if (disk.permission !== "granted" && disk.answer === "granted")
          disk.permission = "granted";
        return disk.permission === "granted" ? "granted" : disk.answer;
      },
    };
  })();
}
