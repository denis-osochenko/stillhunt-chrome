import { beforeEach, describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import {
  type PermissionHandle,
  queryReadWrite,
  queryRegistered,
  registerFile,
  registeredFile,
  removeRegisteredFile,
  requestReadWrite,
  requestRegistered,
  toRegisteredFile,
} from "./file-handles";

const enc = new TextEncoder();

interface FakeHandle {
  name: string;
  getFile(): Promise<File>;
  createWritable(): Promise<{
    write(data: Uint8Array<ArrayBuffer>): Promise<void>;
    close(): Promise<void>;
    abort(): Promise<void>;
  }>;
  queryPermission(desc: { mode: "readwrite" }): Promise<PermissionState>;
  requestPermission(desc: { mode: "readwrite" }): Promise<PermissionState>;
}

interface HandleState {
  bytes: Uint8Array<ArrayBuffer>;
  writes: number;
  aborted: number;
}

function fakeHandle(
  state: HandleState,
  opts: {
    name?: string;
    failWrite?: Error;
    permission?: PermissionState;
    requestResult?: PermissionState;
  } = {},
): PermissionHandle {
  const handle: FakeHandle = {
    name: opts.name ?? "Job tracker.xlsx",
    async getFile() {
      return new File([state.bytes], handle.name, {
        type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      });
    },
    async createWritable() {
      let pending: Uint8Array<ArrayBuffer> | null = null;
      return {
        async write(data: Uint8Array<ArrayBuffer>) {
          if (opts.failWrite !== undefined) throw opts.failWrite;
          pending = data;
        },
        async close() {
          if (pending !== null) state.bytes = pending;
          state.writes++;
        },
        async abort() {
          pending = null;
          state.aborted++;
        },
      };
    },
    async queryPermission() {
      return opts.permission ?? "prompt";
    },
    async requestPermission() {
      return opts.requestResult ?? opts.permission ?? "prompt";
    },
  };
  return handle as unknown as PermissionHandle;
}

/**
 * A reference-storing IndexedDB stub: real browsers structured-clone a
 * FileSystemFileHandle into the store, this keeps the object as it is. Only
 * the open/transaction/get/put/delete surface the registry uses.
 */
function installIdbStub(): void {
  const stores = new Map<string, Map<string, unknown>>();
  const settle = <T>(run: () => T): IDBRequest<T> => {
    const req = {
      result: undefined as T | undefined,
      error: null as unknown,
      onsuccess: null as ((event: Event) => void) | null,
      onerror: null as ((event: Event) => void) | null,
    };
    queueMicrotask(() => {
      try {
        req.result = run();
        req.onsuccess?.(req as unknown as Event);
      } catch (e) {
        req.error = e;
        req.onerror?.(req as unknown as Event);
      }
    });
    return req as unknown as IDBRequest<T>;
  };
  const db = {
    createObjectStore() {
      /* the stub always has the store */
    },
    close() {},
    transaction(name: string) {
      if (!stores.has(name)) stores.set(name, new Map());
      const store = must(stores.get(name));
      const transaction = {
        oncomplete: null as (() => void) | null,
        objectStore() {
          return {
            get(key: string) {
              return settle(() => store.get(key) as never);
            },
            put(value: unknown, key: string) {
              return settle(() => {
                store.set(key, value);
                return undefined as never;
              });
            },
            delete(key: string) {
              return settle(() => {
                store.delete(key);
                return undefined as never;
              });
            },
          };
        },
      };
      queueMicrotask(() => transaction.oncomplete?.());
      return transaction as unknown as IDBTransaction;
    },
  };
  globalThis.indexedDB = {
    open() {
      const req = {
        result: db,
        error: null as unknown,
        onupgradeneeded: null as ((event: Event) => void) | null,
        onsuccess: null as ((event: Event) => void) | null,
        onerror: null as ((event: Event) => void) | null,
      };
      queueMicrotask(() => {
        req.onupgradeneeded?.(req as unknown as Event);
        req.onsuccess?.(req as unknown as Event);
      });
      return req as unknown as IDBOpenDBRequest;
    },
  } as unknown as IDBFactory;
}

describe("file handle registry", () => {
  beforeEach(() => {
    installIdbStub();
  });

  it("registers a handle and reads it back through the seam", async () => {
    const state: HandleState = {
      bytes: enc.encode("first"),
      writes: 0,
      aborted: 0,
    };
    const id = await registerFile(fakeHandle(state), "Job tracker.xlsx");
    expect(id).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
    const file = await registeredFile(id);
    expect(file?.name).toBe("Job tracker.xlsx");
    expect(file === undefined ? null : await file.read()).toEqual(
      enc.encode("first"),
    );
  });

  it("writes through the seam and keeps the file's name", async () => {
    const state: HandleState = {
      bytes: enc.encode("first"),
      writes: 0,
      aborted: 0,
    };
    const id = await registerFile(
      fakeHandle(state, { name: "mine.xlsx" }),
      "mine.xlsx",
    );
    const file = must(await registeredFile(id));
    expect(file.name).toBe("mine.xlsx");
    await file.write(enc.encode("second"));
    expect(state.writes).toBe(1);
    expect(state.bytes).toEqual(enc.encode("second"));
  });

  it("aborts and rethrows a failed write, leaving the file as it was", async () => {
    const state: HandleState = {
      bytes: enc.encode("first"),
      writes: 0,
      aborted: 0,
    };
    const fail = new Error("locked");
    fail.name = "NoModificationAllowedError";
    const id = await registerFile(
      fakeHandle(state, { failWrite: fail }),
      "locked.xlsx",
    );
    const file = must(await registeredFile(id));
    await expect(file.write(enc.encode("second"))).rejects.toThrow(fail);
    expect(state.aborted).toBe(1);
    expect(state.writes).toBe(0);
    expect(state.bytes).toEqual(enc.encode("first"));
  });

  it("falls back to the registered name when the handle has none", () => {
    const state: HandleState = {
      bytes: new Uint8Array(),
      writes: 0,
      aborted: 0,
    };
    const file = toRegisteredFile(
      fakeHandle(state, { name: "" }),
      "fallback.xlsx",
    );
    expect(file.name).toBe("fallback.xlsx");
  });

  it("knows nothing about an unknown or removed id", async () => {
    const state: HandleState = {
      bytes: enc.encode("x"),
      writes: 0,
      aborted: 0,
    };
    const id = await registerFile(fakeHandle(state), "gone.xlsx");
    expect(await registeredFile("no-such-id")).toBeUndefined();
    await removeRegisteredFile(id);
    expect(await registeredFile(id)).toBeUndefined();
  });

  it("reports and asks for read-write access", async () => {
    const state: HandleState = {
      bytes: new Uint8Array(),
      writes: 0,
      aborted: 0,
    };
    const granted = fakeHandle(state, { permission: "granted" });
    const prompt = fakeHandle(state, { requestResult: "granted" });
    expect(await queryReadWrite(granted)).toBe(true);
    expect(await queryReadWrite(prompt)).toBe(false);
    expect(await requestReadWrite(prompt)).toBe(true);
    expect(await requestReadWrite(fakeHandle(state))).toBe(false);
  });

  it("answers the access questions of a registered file (PRD §7.1)", async () => {
    const state: HandleState = {
      bytes: new Uint8Array(),
      writes: 0,
      aborted: 0,
    };
    const grantedId = await registerFile(
      fakeHandle(state, { permission: "granted" }),
      "granted.xlsx",
    );
    const promptId = await registerFile(
      fakeHandle(state, { requestResult: "granted" }),
      "prompt.xlsx",
    );
    expect(await queryRegistered(grantedId)).toBe(true);
    expect(await queryRegistered(promptId)).toBe(false);
    expect(await requestRegistered(promptId)).toBe(true);
    expect(await requestRegistered("no-such-id")).toBe(false);
    expect(await queryRegistered("no-such-id")).toBe(false);
  });
});
