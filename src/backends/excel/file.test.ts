import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import {
  ensureAccess,
  fileError,
  handleFile,
  hasAccess,
  type FileHandle,
} from "./file";

/** A browser file handle in memory; `fail` makes the named method throw once. */
function fakeHandle(
  opts: {
    name?: string;
    bytes?: Uint8Array;
    permission?: PermissionState;
    requested?: PermissionState;
    fail?: Partial<
      Record<
        | "getFile"
        | "createWritable"
        | "close"
        | "write"
        | "queryPermission"
        | "requestPermission",
        unknown
      >
    >;
  } = {},
) {
  let bytes = opts.bytes ?? new Uint8Array([1, 2, 3]);
  const calls: string[] = [];
  const fail = new Map<string, unknown>(Object.entries(opts.fail ?? {}));
  const take = (name: string): void => {
    calls.push(name);
    const err = fail.get(name);
    if (err !== undefined) {
      fail.delete(name);
      throw err;
    }
  };
  const aborted = { count: 0 };
  const written: Uint8Array[] = [];
  const handle: FileHandle = {
    name: opts.name ?? "Jobs.xlsx",
    async queryPermission() {
      take("queryPermission");
      return opts.permission ?? "granted";
    },
    async requestPermission() {
      take("requestPermission");
      return opts.requested ?? "granted";
    },
    async getFile() {
      take("getFile");
      const copy = bytes.slice();
      return {
        arrayBuffer: async () => copy.buffer,
      } as unknown as File;
    },
    async createWritable() {
      take("createWritable");
      let pending: Uint8Array | undefined;
      return {
        async write(data: BufferSource) {
          take("write");
          pending = new Uint8Array(
            data instanceof ArrayBuffer
              ? data
              : (data as ArrayBufferView).buffer,
          ).slice();
        },
        async close() {
          take("close");
          if (pending === undefined) throw new Error("nothing written");
          bytes = pending;
          written.push(pending);
        },
        async abort() {
          aborted.count++;
        },
      } as unknown as FileSystemWritableFileStream;
    },
  } as unknown as FileHandle;
  return {
    handle,
    calls,
    aborted,
    written,
    current: () => bytes,
  };
}

const dom = (name: string) => Object.assign(new Error(name), { name });

describe("handleFile", () => {
  it("takes the name from the handle", () => {
    expect(handleFile(fakeHandle({ name: "Tracker.xlsx" }).handle).name).toBe(
      "Tracker.xlsx",
    );
  });

  it("reads the whole file through getFile after checking the permission", async () => {
    const f = fakeHandle({ bytes: new Uint8Array([9, 8, 7]) });
    const got = await handleFile(f.handle).read();
    expect([...got]).toEqual([9, 8, 7]);
    expect(f.calls).toEqual(["queryPermission", "getFile"]);
  });

  it("never prompts: reads and writes do not call requestPermission", async () => {
    const f = fakeHandle();
    await handleFile(f.handle).read();
    await handleFile(f.handle).write(new Uint8Array([4]));
    expect(f.calls).not.toContain("requestPermission");
  });

  it("writes through createWritable, write and close, replacing the file", async () => {
    const f = fakeHandle();
    await handleFile(f.handle).write(new Uint8Array([5, 6]));
    expect([...f.current()]).toEqual([5, 6]);
    expect(f.calls).toEqual([
      "queryPermission",
      "createWritable",
      "write",
      "close",
    ]);
    expect(f.aborted.count).toBe(0);
  });

  it("refuses with FileAccess when the permission is not granted, and touches nothing", async () => {
    for (const permission of ["prompt", "denied"] as const) {
      const f = fakeHandle({ permission });
      const read = await handleFile(f.handle)
        .read()
        .catch((e: unknown) => e);
      expect(read).toMatchObject({ code: "FileAccess" });
      const write = await handleFile(f.handle)
        .write(new Uint8Array([1]))
        .catch((e: unknown) => e);
      expect(write).toMatchObject({ code: "FileAccess" });
      expect(f.calls).toEqual(["queryPermission", "queryPermission"]);
    }
  });

  it("maps a missing file to FileMissing on read and write", async () => {
    const f = fakeHandle({ fail: { getFile: dom("NotFoundError") } });
    await expect(handleFile(f.handle).read()).rejects.toMatchObject({
      code: "FileMissing",
    });
    const g = fakeHandle({ fail: { createWritable: dom("NotFoundError") } });
    await expect(
      handleFile(g.handle).write(new Uint8Array([1])),
    ).rejects.toMatchObject({ code: "FileMissing" });
  });

  it("maps a lock to FileInUse, whichever step reports it", async () => {
    const f = fakeHandle({
      fail: { createWritable: dom("NoModificationAllowedError") },
    });
    await expect(
      handleFile(f.handle).write(new Uint8Array([1])),
    ).rejects.toMatchObject({ code: "FileInUse" });
    const g = fakeHandle({ fail: { getFile: dom("NotReadableError") } });
    await expect(handleFile(g.handle).read()).rejects.toMatchObject({
      code: "FileInUse",
    });
  });

  it("aborts the stream and keeps the old file when a write fails", async () => {
    const f = fakeHandle({
      bytes: new Uint8Array([1]),
      fail: { write: dom("NotReadableError") },
    });
    await expect(
      handleFile(f.handle).write(new Uint8Array([2])),
    ).rejects.toMatchObject({ code: "FileInUse" });
    expect(f.aborted.count).toBe(1);
    expect([...f.current()]).toEqual([1]);
  });

  it("maps a refused write to FileNotWritable and aborts", async () => {
    const f = fakeHandle({ fail: { close: dom("QuotaExceededError") } });
    await expect(
      handleFile(f.handle).write(new Uint8Array([2])),
    ).rejects.toMatchObject({
      code: "FileNotWritable",
      message: "it can't be changed",
    });
    expect(f.aborted.count).toBe(1);
  });

  it("maps a withdrawn permission reported by the browser to FileAccess", async () => {
    const f = fakeHandle({ fail: { createWritable: dom("NotAllowedError") } });
    await expect(
      handleFile(f.handle).write(new Uint8Array([2])),
    ).rejects.toMatchObject({ code: "FileAccess" });
  });
});

describe("hasAccess and ensureAccess", () => {
  it("hasAccess is true only when granted, and never prompts", async () => {
    expect(await hasAccess(fakeHandle().handle)).toBe(true);
    expect(await hasAccess(fakeHandle({ permission: "prompt" }).handle)).toBe(
      false,
    );
  });

  it("ensureAccess asks for read and write and resolves when granted", async () => {
    const f = fakeHandle({ requested: "granted" });
    await ensureAccess(f.handle);
    expect(f.calls).toEqual(["requestPermission"]);
  });

  it("ensureAccess refuses with FileAccess and the request text", async () => {
    const err = await ensureAccess(
      fakeHandle({ requested: "denied" }).handle,
    ).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TrackerError);
    expect(err).toMatchObject({
      code: "FileAccess",
      message: `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    });
  });
});

describe("fileError", () => {
  it("passes a tracker error through", () => {
    const e = new TrackerError("FileNotExcel", "x");
    expect(fileError(e, "read")).toBe(e);
  });

  it("maps an unknown read failure to Unknown and an unknown write one to FileNotWritable", () => {
    expect(fileError(new Error("?"), "read")).toMatchObject({
      code: "Unknown",
    });
    expect(fileError(new Error("?"), "write")).toMatchObject({
      code: "FileNotWritable",
    });
  });
});
