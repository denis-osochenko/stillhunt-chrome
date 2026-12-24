import { describe, expect, it } from "vitest";
import { fakeIndexedDb } from "@@/test/fakes/indexed-db";
import { createHandleStore } from "./file-handles";

describe("the handle store", () => {
  it("gives back the handle itself, to every page and the worker", async () => {
    const db = fakeIndexedDb();
    const handle = { name: "Jobs.xlsx" };
    await createHandleStore(() => db).put("a", handle);
    const other = createHandleStore<typeof handle>(() => db);
    expect(await other.get("a")).toBe(handle);
    expect(await other.get("b")).toBeUndefined();
  });

  it("forgets every file but the current one, or all", async () => {
    const db = fakeIndexedDb();
    const store = createHandleStore<number>(() => db);
    for (const [i, id] of ["a", "b", "c"].entries()) await store.put(id, i);
    await store.keepOnly("b");
    expect([await store.get("a"), await store.get("b")]).toEqual([
      undefined,
      1,
    ]);
    await store.keepOnly(null);
    expect(await store.get("b")).toBeUndefined();
  });

  it("closes its connection after every call, also a failed one", async () => {
    const db = fakeIndexedDb();
    const store = createHandleStore<number>(() => db);
    await store.put("a", 1);
    expect(db.connections).toBe(0);
    const failing = {
      open: db.open,
      get connections() {
        return db.connections;
      },
    } as unknown as IDBFactory;
    const broken = createHandleStore<number>(() => ({
      ...failing,
      open: (name: string) => {
        const r = db.open(name);
        queueMicrotask(() => {
          Object.assign(r.result, {
            transaction: () => {
              throw new Error("broken");
            },
          });
        });
        return r;
      },
    }));
    await expect(broken.get("a")).rejects.toThrow();
    expect(db.connections).toBe(0);
  });
});
