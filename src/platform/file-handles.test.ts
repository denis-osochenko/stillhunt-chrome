import { describe, expect, it } from "vitest";
import { fakeFileHandle } from "@@/test/fakes/file-handle";
import { indexedDbHandles } from "./file-handles";

type Req = {
  result: unknown;
  error: unknown;
  onsuccess: (() => void) | null;
  onerror: (() => void) | null;
  onupgradeneeded: (() => void) | null;
};

/** A tiny IDBFactory: one database, one object store, requests answered on the next microtask. */
function fakeIdb() {
  const rows = new Map<IDBValidKey, unknown>();
  const opened: { name: string; version: number; stores: string[] } = {
    name: "",
    version: 0,
    stores: [],
  };
  const later = (req: Req, run: () => unknown) =>
    queueMicrotask(() => {
      req.result = run();
      req.onsuccess?.();
    });
  const store = {
    get: (key: IDBValidKey) => {
      const req = blank();
      later(req, () => rows.get(key));
      return req;
    },
    put: (value: unknown, key: IDBValidKey) => {
      const req = blank();
      later(req, () => {
        rows.set(key, value);
        return key;
      });
      return req;
    },
    delete: (key: IDBValidKey) => {
      const req = blank();
      later(req, () => rows.delete(key));
      return req;
    },
    getAllKeys: () => {
      const req = blank();
      later(req, () => [...rows.keys()]);
      return req;
    },
  };
  const database = {
    createObjectStore: (name: string) => {
      opened.stores.push(name);
      return store;
    },
    transaction: (name: string) => {
      expect(opened.stores).toContain(name);
      return { objectStore: () => store };
    },
  };
  const factory = {
    open: (name: string, version: number) => {
      const req = blank();
      opened.name = name;
      opened.version = version;
      queueMicrotask(() => {
        req.result = database;
        req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
  };
  return { idb: factory as unknown as IDBFactory, rows, opened };
}

function blank(): Req & IDBRequest {
  return {
    result: undefined,
    error: null,
    onsuccess: null,
    onerror: null,
    onupgradeneeded: null,
  } as unknown as Req & IDBRequest;
}

describe("indexedDbHandles", () => {
  it("opens the files database and its handles store", async () => {
    const { idb, opened } = fakeIdb();
    await indexedDbHandles(idb).get("a");
    expect(opened).toEqual({
      name: "sh:files",
      version: 1,
      stores: ["handles"],
    });
  });

  it("stores a handle under its id and reads it back", async () => {
    const { idb, rows } = fakeIdb();
    const handles = indexedDbHandles(idb);
    const handle = fakeFileHandle({ name: "a.xlsx", bytes: new Uint8Array() });
    await handles.put("a", handle);
    expect(rows.get("a")).toBe(handle);
    expect(await handles.get("a")).toBe(handle);
  });

  it("reads null for an id that was never stored", async () => {
    const { idb } = fakeIdb();
    expect(await indexedDbHandles(idb).get("nope")).toBeNull();
  });

  it("retain(id) drops every other handle and keeps that one", async () => {
    const { idb, rows } = fakeIdb();
    const handles = indexedDbHandles(idb);
    const h = fakeFileHandle({ name: "x.xlsx", bytes: new Uint8Array() });
    await handles.put("a", h);
    await handles.put("b", h);
    await handles.put("c", h);
    await handles.retain("a");
    expect([...rows.keys()]).toEqual(["a"]);
  });

  it("retain(null) drops every handle", async () => {
    const { idb, rows } = fakeIdb();
    const handles = indexedDbHandles(idb);
    const h = fakeFileHandle({ name: "x.xlsx", bytes: new Uint8Array() });
    await handles.put("a", h);
    await handles.put("b", h);
    await handles.retain(null);
    expect([...rows.keys()]).toEqual([]);
  });
});

describe("indexedDbHandles open failures", () => {
  it("opens again on the next call after a failed open", async () => {
    const real = fakeIdb();
    let attempts = 0;
    const idb = {
      open: (name: string, version: number) => {
        attempts += 1;
        if (attempts > 1) return real.idb.open(name, version);
        const req = blank();
        queueMicrotask(() => {
          req.error = new DOMException("blocked", "UnknownError");
          req.onerror?.();
        });
        return req;
      },
    } as unknown as IDBFactory;
    const handles = indexedDbHandles(idb);
    await expect(handles.get("a")).rejects.toMatchObject({
      name: "UnknownError",
    });
    expect(await handles.get("a")).toBeNull();
    expect(attempts).toBe(2);
  });
});
