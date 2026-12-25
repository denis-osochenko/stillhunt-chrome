import { describe, expect, it } from "vitest";
import { fakeFileHandle, fakeHandleStore } from "@@/test/fakes/file-handle";
import { TrackerFile } from "./file";

const BYTES = new Uint8Array([1, 2, 3]);
const NEW = new Uint8Array([9, 8, 7, 6]);
const OTHER = new Uint8Array([5, 5]);

function setup(
  over: Parameters<typeof fakeFileHandle>[0] = {
    name: "jobs.xlsx",
    bytes: BYTES,
  },
) {
  const handle = fakeFileHandle(over);
  const store = fakeHandleStore({ f1: handle });
  // The delays the file waits, in order; no test waits real time.
  const waits: number[] = [];
  const wait = async (ms: number): Promise<void> => {
    waits.push(ms);
  };
  return { handle, file: new TrackerFile(store, "f1", { wait }), waits };
}

function errorOf(
  p: Promise<unknown>,
): Promise<{ code?: string; message: string }> {
  return p.then(
    () => {
      throw new Error("expected a rejection");
    },
    (e: { code?: string; message: string }) => e,
  );
}

describe("TrackerFile without a handle", () => {
  it("reports FileNotHere for every call", async () => {
    const file = new TrackerFile(fakeHandleStore(), "missing");
    expect(await errorOf(file.read())).toMatchObject({
      code: "FileNotHere",
      message: "the file has not been opened in this browser",
    });
    expect(await errorOf(file.currentStamp())).toMatchObject({
      code: "FileNotHere",
    });
    expect(await errorOf(file.write(NEW))).toMatchObject({
      code: "FileNotHere",
    });
    expect(await errorOf(file.name())).toMatchObject({ code: "FileNotHere" });
  });
});

describe("TrackerFile name", () => {
  it("returns the handle's name", async () => {
    const { file } = setup();
    expect(await file.name()).toBe("jobs.xlsx");
  });
});

describe("TrackerFile access", () => {
  it.each(["prompt", "denied"] as const)(
    "reports FileAccess before read, stamp and write when permission is %s",
    async (permission) => {
      const { handle, file } = setup();
      handle.permission = permission;
      expect(await errorOf(file.read())).toMatchObject({
        code: "FileAccess",
        message: "access is needed",
      });
      expect(await errorOf(file.currentStamp())).toMatchObject({
        code: "FileAccess",
      });
      expect(await errorOf(file.write(NEW))).toMatchObject({
        code: "FileAccess",
      });
      expect(handle.bytes()).toEqual(BYTES);
    },
  );
});

describe("TrackerFile read", () => {
  it("returns the bytes and sets lastStamp to lastModified:size of the file read", async () => {
    const { file } = setup();
    expect(file.lastStamp).toBeUndefined();
    expect(await file.read()).toEqual(BYTES);
    expect(file.lastStamp).toBe("1000:3");
  });

  it("maps NotFoundError to FileMissing", async () => {
    const { handle, file } = setup();
    handle.remove();
    expect(await errorOf(file.read())).toMatchObject({
      code: "FileMissing",
      message: "it was moved, renamed or deleted",
    });
  });

  it.each(["NoModificationAllowedError", "NotReadableError"])(
    "maps %s from getFile to FileLocked",
    async (name) => {
      const { handle, file, waits } = setup();
      handle.failNext("getFile", name, 4);
      expect(await errorOf(file.read())).toMatchObject({
        code: "FileLocked",
        message: "another program is using it",
      });
      expect(waits).toEqual([100, 300, 600]);
    },
  );

  it("waits out a lock that ends after one attempt on read", async () => {
    const { handle, file, waits } = setup();
    handle.failNext("getFile", "NotReadableError");
    expect(await file.read()).toEqual(BYTES);
    expect(waits).toEqual([100]);
  });

  it("maps any other getFile error to FileUnreadable", async () => {
    const { handle, file } = setup();
    handle.failNext("getFile", "UnknownError");
    expect(await errorOf(file.read())).toMatchObject({
      code: "FileUnreadable",
      message: "it isn't a readable Excel file",
    });
  });

  it("retries once with a fresh getFile when reading the bytes fails with NotReadableError", async () => {
    const { handle, file } = setup();
    const real = handle.getFile;
    let calls = 0;
    handle.getFile = async () => {
      const f = await real.call(handle);
      calls += 1;
      if (calls === 1) {
        Object.assign(f, {
          arrayBuffer: async () => {
            throw new DOMException("busy", "NotReadableError");
          },
        });
      }
      return f;
    };
    expect(await file.read()).toEqual(BYTES);
    expect(calls).toBe(2);
    expect(file.lastStamp).toBe("1000:3");
  });

  it("reports FileLocked when the bytes stay unreadable after the retry", async () => {
    const { handle, file } = setup();
    const real = handle.getFile;
    handle.getFile = async () => {
      const f = await real.call(handle);
      Object.assign(f, {
        arrayBuffer: async () => {
          throw new DOMException("busy", "NotReadableError");
        },
      });
      return f;
    };
    expect(await errorOf(file.read())).toMatchObject({ code: "FileLocked" });
    expect(file.lastStamp).toBeUndefined();
  });

  it("maps NotAllowedError to FileUnreadable while permission is still granted", async () => {
    const { handle, file } = setup();
    handle.failNext("getFile", "NotAllowedError");
    expect(await errorOf(file.read())).toMatchObject({
      code: "FileUnreadable",
    });
  });
});

describe("TrackerFile currentStamp", () => {
  it("returns lastModified:size without setting lastStamp", async () => {
    const { handle, file } = setup();
    expect(await file.currentStamp()).toBe("1000:3");
    expect(file.lastStamp).toBeUndefined();
    handle.setBytes(NEW);
    expect(await file.currentStamp()).toBe("2000:4");
  });
});

describe("TrackerFile write", () => {
  it("writes and sets lastStamp to the new file's stamp when the file is the one last read", async () => {
    const { handle, file } = setup();
    await file.read();
    expect(await file.write(NEW)).toBe(true);
    expect(handle.bytes()).toEqual(NEW);
    expect(file.lastStamp).toBe("2000:4");
  });

  it("writes nothing and returns false when nothing was read yet", async () => {
    const { handle, file } = setup();
    expect(await file.write(NEW)).toBe(false);
    expect(handle.bytes()).toEqual(BYTES);
    expect(file.lastStamp).toBeUndefined();
  });

  it("writes nothing and returns false when the file changed since it was read", async () => {
    const { handle, file } = setup();
    await file.read();
    handle.setBytes(new Uint8Array([5, 5]));
    expect(await file.write(NEW)).toBe(false);
    expect(handle.bytes()).toEqual(new Uint8Array([5, 5]));
    expect(file.lastStamp).toBe("1000:3");
  });

  it("maps NotFoundError on the stamp check to FileMissing", async () => {
    const { handle, file } = setup();
    await file.read();
    handle.remove();
    expect(await errorOf(file.write(NEW))).toMatchObject({
      code: "FileMissing",
    });
  });

  it("maps NotAllowedError to FileReadOnly while permission is still granted", async () => {
    const { handle, file } = setup();
    await file.read();
    handle.createWritable = async () => {
      throw new DOMException("no", "NotAllowedError");
    };
    expect(await errorOf(file.write(NEW))).toMatchObject({
      code: "FileReadOnly",
      message: "it can't be changed",
    });
    expect(handle.bytes()).toEqual(BYTES);
  });

  it("maps NotAllowedError to FileAccess when permission was withdrawn during the write", async () => {
    const { handle, file } = setup();
    await file.read();
    handle.createWritable = async () => {
      handle.permission = "prompt";
      throw new DOMException("no", "NotAllowedError");
    };
    expect(await errorOf(file.write(NEW))).toMatchObject({
      code: "FileAccess",
    });
  });

  it("maps any other createWritable error to FileReadOnly", async () => {
    const { handle, file } = setup();
    await file.read();
    handle.createWritable = async () => {
      throw new DOMException("odd", "UnknownError");
    };
    expect(await errorOf(file.write(NEW))).toMatchObject({
      code: "FileReadOnly",
    });
  });

  it.each(["NoModificationAllowedError", "NotReadableError"])(
    "maps %s on close to FileLocked, aborts the writer and keeps lastStamp",
    async (name) => {
      const { handle, file, waits } = setup();
      await file.read();
      handle.failNext("close", name, 4);
      expect(await errorOf(file.write(NEW))).toMatchObject({
        code: "FileLocked",
      });
      expect(handle.aborted()).toBe(4);
      expect(waits).toEqual([100, 300, 600]);
      expect(handle.bytes()).toEqual(BYTES);
      expect(file.lastStamp).toBe("1000:3");
    },
  );

  it("writes after a lock that ends after one attempt on createWritable", async () => {
    const { handle, file, waits } = setup();
    await file.read();
    handle.failNext("createWritable", "NoModificationAllowedError");
    expect(await file.write(NEW)).toBe(true);
    expect(handle.bytes()).toEqual(NEW);
    expect(waits).toEqual([100]);
  });

  it("returns false, and writes nothing, when the file changed during the wait", async () => {
    const handle = fakeFileHandle({ name: "jobs.xlsx", bytes: BYTES });
    const store = fakeHandleStore({ f1: handle });
    const file = new TrackerFile(store, "f1", {
      wait: async () => handle.setBytes(OTHER),
    });
    await file.read();
    handle.failNext("createWritable", "NotReadableError");
    expect(await file.write(NEW)).toBe(false);
    expect(handle.bytes()).toEqual(OTHER);
  });

  it("does not wait for a missing file", async () => {
    const { handle, file, waits } = setup();
    handle.remove();
    expect(await errorOf(file.read())).toMatchObject({ code: "FileMissing" });
    expect(waits).toEqual([]);
  });

  it("reports FileMissing when close finds the file gone", async () => {
    const { handle, file } = setup();
    await file.read();
    handle.failNext("close", "NotFoundError");
    expect(await errorOf(file.write(NEW))).toMatchObject({
      code: "FileMissing",
    });
  });

  it("ignores a failing abort and reports the write error", async () => {
    const { handle, file } = setup();
    await file.read();
    const real = handle.createWritable.bind(handle);
    handle.createWritable = async () => {
      const writer = await real();
      return {
        write: async () => {
          throw new DOMException("disk", "UnknownError");
        },
        close: writer.close,
        abort: async () => {
          throw new Error("abort broke");
        },
      };
    };
    expect(await errorOf(file.write(NEW))).toMatchObject({
      code: "FileReadOnly",
      message: "it can't be changed",
    });
    expect(handle.bytes()).toEqual(BYTES);
    expect(file.lastStamp).toBe("1000:3");
  });
});

describe("TrackerFile write guards", () => {
  it("keeps another program's bytes when the file changes during writer.write", async () => {
    const { handle, file } = setup();
    await file.read();
    const real = handle.createWritable.bind(handle);
    handle.createWritable = async () => {
      const writer = await real();
      return {
        write: async (data: Uint8Array) => {
          await writer.write(data);
          handle.setBytes(new Uint8Array([7, 7, 7, 7, 7]));
        },
        close: writer.close,
        abort: writer.abort,
      };
    };
    expect(await file.write(NEW)).toBe(false);
    expect(handle.bytes()).toEqual(new Uint8Array([7, 7, 7, 7, 7]));
    expect(handle.aborted()).toBe(1);
    expect(file.lastStamp).toBe("1000:3");
  });

  it("returns true with lastStamp undefined when the stamp cannot be read after close", async () => {
    const { handle, file } = setup();
    await file.read();
    const real = handle.createWritable.bind(handle);
    handle.createWritable = async () => {
      const writer = await real();
      return {
        write: writer.write,
        close: async () => {
          await writer.close();
          handle.failNext("getFile", "NotFoundError");
        },
        abort: writer.abort,
      };
    };
    expect(await file.write(NEW)).toBe(true);
    expect(handle.bytes()).toEqual(NEW);
    expect(file.lastStamp).toBeUndefined();
  });
});

describe("TrackerFile write when the file goes meanwhile", () => {
  it("keeps FileMissing when the file disappears during the write", async () => {
    const handle = fakeFileHandle({ name: "jobs.xlsx", bytes: BYTES });
    const removing = {
      ...handle,
      async createWritable() {
        const writer = await handle.createWritable();
        return {
          write: async (data: Uint8Array) => {
            handle.remove();
            await writer.write(data);
          },
          close: () => writer.close(),
          abort: (reason?: unknown) => writer.abort(reason),
        };
      },
    };
    const file = new TrackerFile(fakeHandleStore({ f1: removing }), "f1");
    await file.read();
    expect(await errorOf(file.write(NEW))).toMatchObject({
      code: "FileMissing",
    });
  });
});
