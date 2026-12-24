import "fake-indexeddb/auto";
import { beforeEach, describe, expect, it } from "vitest";
import { indexedDbHandles } from "./file-handles";

/** Stands in for a handle: the store only clones it. */
const handle = (name: string) => ({ name }) as unknown as FileSystemFileHandle;

beforeEach(async () => {
  await indexedDbHandles().keepOnly(null);
});

describe("indexedDbHandles", () => {
  it("stores, reads and removes a handle by id", async () => {
    const store = indexedDbHandles();
    expect(await store.get("a")).toBeNull();
    await store.put("a", handle("Jobs.xlsx"));
    expect((await indexedDbHandles().get("a"))?.name).toBe("Jobs.xlsx");
    await store.put("a", handle("New.xlsx"));
    expect((await store.get("a"))?.name).toBe("New.xlsx");
    await store.remove("a");
    expect(await store.get("a")).toBeNull();
  });

  it("keeps only the named handle, or none", async () => {
    const store = indexedDbHandles();
    for (const id of ["a", "b", "c"]) await store.put(id, handle(id));
    await store.keepOnly("b");
    expect(await store.get("a")).toBeNull();
    expect((await store.get("b"))?.name).toBe("b");
    expect(await store.get("c")).toBeNull();
    await store.keepOnly(null);
    expect(await store.get("b")).toBeNull();
  });

  it("rejects what cannot be stored", async () => {
    await expect(
      indexedDbHandles().put("a", {
        run: () => 1,
      } as unknown as FileSystemFileHandle),
    ).rejects.toThrow();
  });
});
