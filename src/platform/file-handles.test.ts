import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import {
  keepFileHandles,
  readFileHandle,
  saveFileHandle,
} from "./file-handles";

/** IndexedDB copies what it stores, so a plain object stands in for a handle. */
const handle = (name: string) => ({ name }) as FileSystemFileHandle;

describe("file handles", () => {
  beforeEach(() => keepFileHandles(null));

  it("keeps a handle under its id", async () => {
    await saveFileHandle("a", handle("Jobs.xlsx"));
    expect(await readFileHandle("a")).toEqual({ name: "Jobs.xlsx" });
    expect(await readFileHandle("b")).toBeNull();
  });

  it("forgets every file but the one kept", async () => {
    for (const id of ["a", "b", "c"]) await saveFileHandle(id, handle(id));
    await keepFileHandles("b");
    expect(await readFileHandle("a")).toBeNull();
    expect(await readFileHandle("b")).not.toBeNull();
    await keepFileHandles(null);
    expect(await readFileHandle("b")).toBeNull();
  });
});
