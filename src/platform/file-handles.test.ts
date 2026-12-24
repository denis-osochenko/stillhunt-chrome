import { describe, expect, it } from "vitest";
import { fileHandles } from "./file-handles";

/** Just the calls the handle store makes; requests settle on a microtask. */
function fakeFactory() {
  const data = new Map<string, unknown>();
  let created = false;
  let closed = 0;
  let opened = 0;
  const request = <T>(result: T) => {
    const r = { result } as { result: T; onsuccess?: () => void };
    queueMicrotask(() => r.onsuccess?.());
    return r;
  };
  const factory = {
    open() {
      opened++;
      const tx: { oncomplete?: () => void } = {};
      const store = {
        get: (k: string) => request(data.get(k)),
        put: (v: unknown, k: string) => request(void data.set(k, v)),
        delete: (k: string) => request(void data.delete(k)),
        getAllKeys: () => request([...data.keys()]),
      };
      const db = {
        createObjectStore: () => void (created = true),
        transaction: () => {
          setTimeout(() => tx.oncomplete?.(), 0);
          return Object.assign(tx, { objectStore: () => store });
        },
        close: () => void closed++,
      };
      const open = request(db) as ReturnType<typeof request<typeof db>> & {
        onupgradeneeded?: () => void;
      };
      queueMicrotask(() => !created && open.onupgradeneeded?.());
      return open;
    },
  } as unknown as IDBFactory;
  return { factory, data, counts: () => ({ opened, closed }) };
}

const handle = (name: string) => ({ name }) as FileSystemFileHandle;

describe("file handles", () => {
  it("stores, moves and forgets handles, closing the database each time", async () => {
    const { factory, data, counts } = fakeFactory();
    const handles = fileHandles(factory);
    expect(await handles.get("a")).toBeNull();
    await handles.put("a", handle("one"));
    await handles.put("b", handle("two"));
    expect(await handles.get("a")).toEqual(handle("one"));
    await handles.move("a", "c");
    await handles.move("missing", "b");
    await handles.move("b", "b");
    expect([...data.keys()].sort()).toEqual(["b", "c"]);
    await handles.keepOnly("c");
    expect([...data.keys()]).toEqual(["c"]);
    await handles.keepOnly(null);
    expect(data.size).toBe(0);
    expect(counts().closed).toBe(counts().opened);
  });
});
