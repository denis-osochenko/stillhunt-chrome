import { describe, expect, it, vi } from "vitest";
import { createFakeFile } from "@@/test/fakes/fake-file";
import {
  FileError,
  fileStamp,
  readContent,
  StaleFile,
  writeContent,
} from "./file";

const bytes = new TextEncoder().encode("old");
const next = new TextEncoder().encode("newer");

const failing = (on: "read" | "write", name: string) => {
  const file = createFakeFile(bytes);
  file.failing[on] = name;
  return file;
};

describe("file", () => {
  it("reads the bytes with a stamp that changes when the file does", async () => {
    const file = createFakeFile(bytes);
    const first = await readContent(file);
    expect(first.bytes).toEqual(bytes);
    expect(await fileStamp(file)).toBe(first.stamp);
    file.replace(next);
    expect(await fileStamp(file)).not.toBe(first.stamp);
  });

  it("saves and returns the new stamp", async () => {
    const file = createFakeFile(bytes);
    const stamp = await writeContent(file, next);
    expect(file.bytes()).toEqual(next);
    expect(stamp).toBe(await fileStamp(file));
  });

  it("does not save over a file that changed since it was read", async () => {
    const file = createFakeFile(bytes);
    const { stamp } = await readContent(file);
    file.replace(new TextEncoder().encode("theirs"));
    await expect(writeContent(file, next, stamp)).rejects.toThrow(StaleFile);
    expect(new TextDecoder().decode(file.bytes())).toBe("theirs");
  });

  it.each([
    ["NotFoundError", "missing"],
    ["NoModificationAllowedError", "busy"],
    ["NotReadableError", "busy"],
    ["QuotaExceededError", "unwritable"],
  ])("tells %s as %s", async (name, kind) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    for (const run of [
      () => readContent(failing("read", name)),
      () => writeContent(failing("write", name), next),
    ]) {
      const error = await run().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(FileError);
      expect((error as FileError).kind).toBe(kind);
    }
    vi.restoreAllMocks();
  });

  it("asks for access when Chrome has withdrawn it", async () => {
    const file = createFakeFile(bytes);
    file.permission = "prompt";
    for (const run of [
      () => readContent(file),
      () => fileStamp(file),
      () => writeContent(file, next),
    ])
      await expect(run()).rejects.toMatchObject({
        code: "FileAccess",
        message:
          "Allow access to “Jobs.xlsx” to see the latest copy and make changes.",
      });
  });
});
