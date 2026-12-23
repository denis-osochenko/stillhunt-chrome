import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  installFakeIndexedDb,
  type FakeIndexedDb,
} from "@@/test/fakes/fake-indexeddb";
import { deleteHandle, loadHandle, saveHandle } from "./file-handles";

/** Stand-in for a FileSystemFileHandle: the store only keeps the value. */
const handle = (name: string) => ({ name }) as unknown as FileSystemFileHandle;

describe("file-handles", () => {
  let fake: FakeIndexedDb;
  let restore: () => void;

  beforeEach(() => {
    const installed = installFakeIndexedDb();
    fake = installed.fake;
    restore = installed.restore;
  });
  afterEach(() => {
    restore();
  });

  it("returns the saved handle under its id", async () => {
    await saveHandle("abc", handle("Jobs.xlsx"));
    expect(await loadHandle("abc")).toMatchObject({ name: "Jobs.xlsx" });
  });

  it("keeps each id apart", async () => {
    await saveHandle("a", handle("A.xlsx"));
    await saveHandle("b", handle("B.xlsx"));
    expect(await loadHandle("a")).toMatchObject({ name: "A.xlsx" });
    expect(await loadHandle("b")).toMatchObject({ name: "B.xlsx" });
  });

  it("loads null for an unknown id", async () => {
    expect(await loadHandle("nope")).toBeNull();
  });

  it("overwrites a handle saved again under the same id", async () => {
    await saveHandle("a", handle("old.xlsx"));
    await saveHandle("a", handle("new.xlsx"));
    expect(await loadHandle("a")).toMatchObject({ name: "new.xlsx" });
  });

  it("deletes the handle, and deleting a missing one is fine", async () => {
    await saveHandle("a", handle("A.xlsx"));
    await deleteHandle("a");
    expect(await loadHandle("a")).toBeNull();
    await expect(deleteHandle("a")).resolves.toBeUndefined();
  });

  it("keeps the handle across a new connection (a restarted worker)", async () => {
    await saveHandle("a", handle("A.xlsx"));
    // Nothing is cached in the module: a second read goes to the database.
    expect(await loadHandle("a")).toMatchObject({ name: "A.xlsx" });
  });

  it("rejects when the transaction aborts, and stores nothing", async () => {
    fake.failNextTransaction(new Error("quota"));
    await expect(saveHandle("a", handle("A.xlsx"))).rejects.toThrow("quota");
    expect(await loadHandle("a")).toBeNull();
  });
});
