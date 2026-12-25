import type { FileHandle, FilePermission } from "@/backends/excel-file/file";

export interface FakeFileHandle extends FileHandle {
  /** What `queryPermission` reports. */
  permission: FilePermission;
  /** What `requestPermission` answers. */
  answer: FilePermission;
  /** The bytes the file holds now. */
  bytes(): Uint8Array;
  /** An outside change: the bytes and `lastModified` move on. */
  setBytes(bytes: Uint8Array): void;
  /** The file is gone: `getFile` and `createWritable` fail with NotFoundError. */
  remove(): void;
  /** Makes the next `times` calls of `op` throw a DOMException with this name. */
  failNext(
    op: "getFile" | "createWritable" | "close",
    name: string,
    times?: number,
  ): void;
  /** How many writers were aborted. */
  aborted(): number;
}

/** An in-memory file handle; the bytes change only on a writer's close. */
export function fakeFileHandle({
  name,
  bytes,
}: {
  name: string;
  bytes: Uint8Array;
}): FakeFileHandle {
  let content = bytes;
  let modified = 1_000;
  let removed = false;
  let aborts = 0;
  const failures = new Map<string, { name: string; left: number }>();
  const take = (op: string): void => {
    const failure = failures.get(op);
    if (failure === undefined) return;
    failure.left -= 1;
    if (failure.left === 0) failures.delete(op);
    throw new DOMException(`${op} failed`, failure.name);
  };
  const changed = (next: Uint8Array): void => {
    content = next;
    modified += 1_000;
  };

  const handle: FakeFileHandle = {
    name,
    permission: "granted",
    answer: "granted",
    bytes: () => content,
    setBytes: changed,
    remove: () => {
      removed = true;
    },
    failNext: (op, failure, times = 1) => {
      failures.set(op, { name: failure, left: times });
    },
    aborted: () => aborts,
    async getFile() {
      take("getFile");
      if (removed) throw new DOMException(`${name} is gone`, "NotFoundError");
      return new File([content.slice()], name, { lastModified: modified });
    },
    async createWritable() {
      take("createWritable");
      if (removed) throw new DOMException(`${name} is gone`, "NotFoundError");
      const chunks: Uint8Array[] = [];
      return {
        async write(data: Uint8Array) {
          chunks.push(data.slice());
        },
        async close() {
          take("close");
          const size = chunks.reduce((n, c) => n + c.byteLength, 0);
          const next = new Uint8Array(size);
          let at = 0;
          for (const c of chunks) {
            next.set(c, at);
            at += c.byteLength;
          }
          changed(next);
        },
        async abort() {
          aborts += 1;
          chunks.length = 0;
        },
      };
    },
    async queryPermission() {
      return handle.permission;
    },
    async requestPermission() {
      return handle.answer;
    },
  };
  return handle;
}

/** A FileStore and HandleStore in memory: `get`, `put`, `retain`, plus the ids held. */
export function fakeHandleStore(entries: Record<string, FileHandle> = {}) {
  const held = new Map<string, FileHandle>(Object.entries(entries));
  return {
    get: async (id: string): Promise<FileHandle | null> => held.get(id) ?? null,
    put: async (id: string, handle: FileHandle): Promise<void> => {
      held.set(id, handle);
    },
    retain: async (id: string | null): Promise<void> => {
      for (const key of [...held.keys()]) {
        if (id === null || key !== id) held.delete(key);
      }
    },
    /** The ids held now, in insertion order. */
    ids: (): string[] => [...held.keys()],
  };
}
