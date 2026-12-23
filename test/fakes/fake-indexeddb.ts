/**
 * An in-memory stand-in for the IndexedDB calls the product uses: open with
 * upgrade, transaction, objectStore, put, get, delete, close, and the
 * oncomplete / onerror / onabort / onsuccess / onupgradeneeded handlers.
 * Requests and transactions finish on a later macrotask, as real ones do.
 */
type Handler = (() => void) | null;

interface Request {
  result: unknown;
  error: unknown;
  onsuccess: Handler;
  onerror: Handler;
}

interface Database {
  version: number;
  stores: Map<string, Map<unknown, unknown>>;
}

export interface FakeIndexedDb {
  open(name: string, version?: number): Request & { onupgradeneeded: Handler };
  /** Forgets every database (a fresh profile). */
  reset(): void;
  /** The next transaction aborts with `error` and changes nothing. */
  failNextTransaction(error: unknown): void;
}

const later = (fn: () => void): void => {
  setTimeout(fn, 0);
};

export function createFakeIndexedDb(): FakeIndexedDb {
  let databases = new Map<string, Database>();
  let doomed: { error: unknown } | undefined;

  function makeTransaction(
    db: Database,
    storeName: string,
    fail: { error: unknown } | undefined,
  ) {
    const tx = {
      error: undefined as unknown,
      oncomplete: null as Handler,
      onerror: null as Handler,
      onabort: null as Handler,
      objectStore() {
        const store = db.stores.get(storeName);
        if (store === undefined) throw new Error(`no store ${storeName}`);
        const request = (action: () => unknown): Request => {
          const req: Request = {
            result: undefined,
            error: undefined,
            onsuccess: null,
            onerror: null,
          };
          pending++;
          later(() => {
            pending--;
            if (fail === undefined) req.result = action();
            req.onsuccess?.();
            settle();
          });
          return req;
        };
        return {
          put: (value: unknown, key: unknown) =>
            request(() => store.set(key, value)),
          get: (key: unknown) => request(() => store.get(key)),
          delete: (key: unknown) => request(() => store.delete(key)),
        };
      },
    };
    let pending = 0;
    let done = false;
    const settle = (): void => {
      if (pending > 0 || done) return;
      later(() => {
        if (pending > 0 || done) return;
        done = true;
        if (fail !== undefined) {
          tx.error = fail.error;
          tx.onerror?.();
          tx.onabort?.();
        } else tx.oncomplete?.();
      });
    };
    later(settle); // a transaction with no requests still completes
    return tx;
  }

  return {
    open(name: string, version = 1) {
      const req: Request & { onupgradeneeded: Handler } = {
        result: undefined,
        error: undefined,
        onsuccess: null,
        onerror: null,
        onupgradeneeded: null,
      };
      later(() => {
        let db = databases.get(name);
        const upgrade = db === undefined || db.version < version;
        if (db === undefined) {
          db = { version, stores: new Map() };
          databases.set(name, db);
        }
        const target = db;
        req.result = {
          transaction(store: string) {
            const fail = doomed;
            doomed = undefined;
            return makeTransaction(target, store, fail);
          },
          createObjectStore(store: string) {
            target.stores.set(store, new Map());
          },
          close() {},
        };
        if (upgrade) {
          target.version = version;
          req.onupgradeneeded?.();
        }
        req.onsuccess?.();
      });
      return req;
    },
    reset() {
      databases = new Map();
      doomed = undefined;
    },
    failNextTransaction(error: unknown) {
      doomed = { error };
    },
  };
}

/** Replaces globalThis.indexedDB with a fresh fake; `restore` puts the old value back. */
export function installFakeIndexedDb(): {
  fake: FakeIndexedDb;
  restore: () => void;
} {
  const g = globalThis as { indexedDB?: unknown };
  const before = g.indexedDB;
  const fake = createFakeIndexedDb();
  g.indexedDB = fake;
  return {
    fake,
    restore: () => {
      g.indexedDB = before;
    },
  };
}
