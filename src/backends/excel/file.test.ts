import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFile, fakeHandles } from "@@/test/fakes/excel/file";
import { TrackerFile } from "./file";

const bytes = (...b: number[]): Uint8Array => Uint8Array.from(b);
const error = (name: string): DOMException => new DOMException("x", name);
const setup = () => {
  const handle = new FakeFile(bytes(1, 2));
  return { handle, file: new TrackerFile(fakeHandles({ a: handle }), "a") };
};
const code = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => null,
    (e: { code?: string }) => e.code,
  );

describe("TrackerFile", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("reads the file with its stamp", async () => {
    const { file } = setup();
    expect(await file.read()).toEqual({ bytes: bytes(1, 2), stamp: "1:2" });
    expect(await file.stamp()).toBe("1:2");
    expect(await file.name()).toBe("Jobs.xlsx");
  });

  it("knows a file that was never opened here, and withdrawn access", async () => {
    const { handle, file } = setup();
    const other = new TrackerFile(fakeHandles({}), "a");
    for (const p of [
      other.read(),
      other.checkAccess(),
      other.replace(bytes(), null),
    ])
      expect(await code(p)).toBe("FileElsewhere");
    expect(await other.stamp()).toBeUndefined();
    expect(await code(file.checkAccess())).toBeNull();
    handle.permission = "prompt";
    expect(await code(file.checkAccess())).toBe("FileAccess");
  });

  it.each([
    ["NotFoundError", "FileMissing"],
    ["TypeError", "FileUnreadable"],
    ["NotAllowedError", "FileNotWritable"],
  ])("reading: %s is %s", async (name, expected) => {
    const { handle, file } = setup();
    handle.getFile = async () => {
      throw error(name);
    };
    expect(await code(file.read())).toBe(expected);
  });

  it("looks again when the file was swapped while it was read, but not for ever", async () => {
    const { handle, file } = setup();
    for (const name of ["NotReadableError", "NotFoundError"]) {
      handle.failures.set("getFile", error(name));
      expect((await file.read()).stamp).toBe("1:2");
    }
    let looks = 0;
    handle.getFile = async () => {
      looks++;
      throw error("NotReadableError");
    };
    expect(await code(file.read())).toBe("FileBusy");
    expect(looks).toBe(3);
  });

  it("replaces the whole content", async () => {
    const { handle, file } = setup();
    expect(await file.replace(bytes(3), "1:2")).toBe(true);
    expect(handle.bytes).toEqual(bytes(3));
  });

  it("leaves a file alone that is not as it was read", async () => {
    const { handle, file } = setup();
    handle.beforeSwap = () => {
      handle.change(bytes(9, 9));
    };
    expect(await file.replace(bytes(3), "1:2")).toBe(false);
    expect(handle.bytes).toEqual(bytes(9, 9));
  });

  it("does not bring back a file that was deleted while saving", async () => {
    const { handle, file } = setup();
    handle.beforeSwap = () => {
      handle.failures.set("getFile", error("NotFoundError"));
    };
    expect(await code(file.replace(bytes(3), "1:2"))).toBe("FileMissing");
    expect(handle.writes).toBe(0);
  });

  it.each([
    ["createWritable", "NoModificationAllowedError", "FileBusy"],
    ["createWritable", "NotAllowedError", "FileNotWritable"],
    ["createWritable", "NotFoundError", "FileMissing"],
    ["write", "QuotaExceededError", "FileNotWritable"],
    ["close", "InvalidStateError", "FileBusy"],
    ["close", "AbortError", "FileNotWritable"],
  ] as const)("saving: %s fails with %s → %s", async (at, name, expected) => {
    const { handle, file } = setup();
    handle.failures.set(at, error(name));
    expect(await code(file.replace(bytes(3), "1:2"))).toBe(expected);
    expect(handle.bytes).toEqual(bytes(1, 2));
  });

  it("says that access is gone when that is why a save failed", async () => {
    const { handle, file } = setup();
    handle.permission = "denied";
    handle.failures.set("createWritable", error("NotAllowedError"));
    expect(await code(file.replace(bytes(3), "1:2"))).toBe("FileAccess");
  });
});
