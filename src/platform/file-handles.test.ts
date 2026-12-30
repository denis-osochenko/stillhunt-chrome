import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeFile } from "@@/test/fakes/excel/fake-file";
import { FakeIndexedDb } from "@@/test/fakes/indexed-db";
import { browserFileHandles, UNUSED_MS } from "./file-handles";

const file = (name: string) => new FakeFile(new Uint8Array(), name);
let db: FakeIndexedDb;

beforeEach(() => {
  db = new FakeIndexedDb();
  vi.stubGlobal("indexedDB", db);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe("browserFileHandles", () => {
  it("another context reads what one stored, by its id", async () => {
    const a = file("a.xlsx");
    const id = await browserFileHandles().add(a);
    expect(id).toMatch(/^[0-9a-f-]{36}$/);
    const worker = browserFileHandles();
    expect(await worker.read(id)).toBe(a);
    expect(await worker.read("other")).toBeNull();
    expect([...db.stores.keys()]).toEqual(["handles"]);
  });

  it("rekey moves a handle over the one that was there", async () => {
    const h = browserFileHandles();
    const [a, b] = [await h.add(file("a")), await h.add(file("b"))];
    await h.rekey(b, a);
    expect((await h.read(a))?.name).toBe("b");
    expect(await h.read(b)).toBeNull();
    await h.rekey("gone", a);
    expect((await h.read(a))?.name).toBe("b");
  });

  it("keepOnly drops the others, or all", async () => {
    const h = browserFileHandles();
    const [a, b] = [await h.add(file("a")), await h.add(file("b"))];
    await h.keepOnly(a);
    expect([(await h.read(a))?.name, await h.read(b)]).toEqual(["a", null]);
    await h.keepOnly(null);
    expect(await h.read(a)).toBeNull();
  });

  it("dropUnused leaves the tracker's file and picks of today", async () => {
    let now = 0;
    const h = browserFileHandles(() => now);
    const [mine, old] = [await h.add(file("mine")), await h.add(file("old"))];
    now = UNUSED_MS;
    const fresh = await h.add(file("fresh"));
    await h.dropUnused(mine);
    const names = await Promise.all(
      [mine, old, fresh].map(async (id) => (await h.read(id))?.name),
    );
    expect(names).toEqual(["mine", undefined, "fresh"]);
  });

  it("opens the database once, and again after a failure or a close", async () => {
    const h = browserFileHandles();
    db.failOpen = new Error("no disk");
    await expect(h.read("a")).rejects.toThrow("no disk");
    await h.read("a");
    await h.read("a");
    expect(db.opened).toBe(2);
    db.close();
    await h.read("a");
    expect(db.opened).toBe(3);
  });
});
