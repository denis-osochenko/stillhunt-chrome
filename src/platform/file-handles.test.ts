import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeIndexedDb } from "@@/test/helpers/fake-idb";
import { getFile, keepOnlyFile, moveFile, putFile } from "./file-handles";

const handle = (name: string) => ({ name }) as FileSystemFileHandle;

describe("stored file handles", () => {
  beforeEach(() => vi.stubGlobal("indexedDB", fakeIndexedDb()));
  afterEach(() => vi.unstubAllGlobals());

  it("keeps a handle by id", async () => {
    expect(await getFile("a")).toBeUndefined();
    await putFile("a", handle("one"));
    expect((await getFile("a"))?.name).toBe("one");
  });

  it("moves a file over another and forgets all but one", async () => {
    await putFile("old", handle("old"));
    await putFile("new", handle("new"));
    await moveFile("new", "old");
    expect((await getFile("old"))?.name).toBe("new");
    expect(await getFile("new")).toBeUndefined();
    await moveFile("missing", "old");
    expect((await getFile("old"))?.name).toBe("new");

    await putFile("b", handle("b"));
    await keepOnlyFile("b");
    expect(await getFile("old")).toBeUndefined();
    expect((await getFile("b"))?.name).toBe("b");
    await keepOnlyFile(null);
    expect(await getFile("b")).toBeUndefined();
  });
});
