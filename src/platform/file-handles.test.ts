import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeIndexedDb } from "@@/test/fakes/files/indexed-db";
import { fileHandles, type FileHandle } from "./file-handles";

const handle = (name: string) => ({ name }) as FileHandle;

describe("fileHandles", () => {
  let data: Map<string, unknown>;
  beforeEach(() => {
    const fake = fakeIndexedDb();
    data = fake.data;
    vi.stubGlobal("indexedDB", fake.indexedDB);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("gives back a stored handle, and null for an unknown ID", async () => {
    const a = handle("a.xlsx");
    await fileHandles.put("1", a);
    expect(await fileHandles.get("1")).toBe(a);
    expect(await fileHandles.get("2")).toBeNull();
  });

  it("move files a handle under another ID, replacing what is there", async () => {
    await fileHandles.put("old", handle("old.xlsx"));
    await fileHandles.put("new", handle("new.xlsx"));
    await fileHandles.move("new", "old");
    expect([...data.entries()]).toEqual([["old", { name: "new.xlsx" }]]);
  });

  it("move keeps the target when there is nothing to move, or both IDs are the same", async () => {
    await fileHandles.put("a", handle("a.xlsx"));
    await fileHandles.move("gone", "a");
    await fileHandles.move("a", "a");
    expect([...data.keys()]).toEqual(["a"]);
  });

  it("keepOnly drops the other handles, or all of them", async () => {
    for (const id of ["a", "b", "c"]) await fileHandles.put(id, handle(id));
    await fileHandles.keepOnly("b");
    expect([...data.keys()]).toEqual(["b"]);
    await fileHandles.keepOnly(null);
    expect(data.size).toBe(0);
  });
});
