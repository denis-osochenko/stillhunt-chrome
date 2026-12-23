/** An in-memory file behind the handle interface the Excel backend uses. */
import type { FileHandleLike } from "@/backends/excel/file";

export interface FakeFile extends FileHandleLike {
  bytes(): Uint8Array;
  /** Another program saves the file. */
  replace(bytes: Uint8Array): void;
  permission: PermissionState;
  /** DOMException name the next calls of that kind fail with. */
  failing: { read?: string; write?: string };
  /** Saves that reached the file. */
  writes: number;
  /** Runs once, between a save's write and its close. */
  duringWrite?: () => void;
}

const failure = (name: string): DOMException => new DOMException("no", name);

export function createFakeFile(
  initial: Uint8Array = new Uint8Array(),
  name = "Jobs.xlsx",
): FakeFile {
  let content = initial.slice();
  let lastModified = 1000;
  const set = (bytes: Uint8Array) => {
    content = bytes.slice();
    lastModified += 1000;
  };
  const file: FakeFile = {
    name,
    permission: "granted",
    failing: {},
    writes: 0,
    bytes: () => content.slice(),
    replace: set,
    queryPermission: async () => file.permission,
    async getFile() {
      if (file.permission !== "granted") throw failure("NotAllowedError");
      if (file.failing.read) throw failure(file.failing.read);
      const bytes = content.slice();
      return {
        lastModified,
        size: bytes.length,
        arrayBuffer: async () => bytes.buffer,
      };
    },
    async createWritable() {
      if (file.permission !== "granted") throw failure("NotAllowedError");
      if (file.failing.write) throw failure(file.failing.write);
      let pending = new Uint8Array();
      return {
        async write(data) {
          pending = data.slice();
          const hook = file.duringWrite;
          delete file.duringWrite;
          hook?.();
        },
        async close() {
          set(pending);
          file.writes++;
        },
        async abort() {},
      };
    },
  };
  return file;
}
