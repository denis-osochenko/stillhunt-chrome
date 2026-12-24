/** The part of IndexedDB the handle store uses, in memory. Values are kept by reference, as Chrome keeps a file handle. */
export function fakeIndexedDb(): IDBFactory & { connections: number } {
  const databases = new Map<string, Map<string, Map<string, unknown>>>();
  function request<T>(run: (r: { upgrade?: () => void }) => T): IDBRequest<T> {
    const r = {
      result: undefined as T | undefined,
      error: null as unknown,
      onsuccess: undefined as (() => void) | undefined,
      onerror: undefined as (() => void) | undefined,
      onupgradeneeded: undefined as (() => void) | undefined,
    };
    queueMicrotask(() => {
      try {
        const hooks: { upgrade?: () => void } = {};
        r.result = run(hooks);
        if (hooks.upgrade) r.onupgradeneeded?.();
        r.onsuccess?.();
      } catch (e) {
        r.error = e;
        r.onerror?.();
      }
    });
    return r as unknown as IDBRequest<T>;
  }
  const factory = {
    connections: 0,
    open: (name: string) =>
      request((hooks) => {
        const known = databases.get(name);
        const stores = known ?? new Map<string, Map<string, unknown>>();
        if (!known) {
          databases.set(name, stores);
          hooks.upgrade = () => undefined;
        }
        factory.connections++;
        return {
          createObjectStore: (s: string) => stores.set(s, new Map()),
          close: () => factory.connections--,
          transaction: () => ({
            objectStore(s: string) {
              const store = stores.get(s);
              if (!store) throw new Error("no such store");
              return {
                get: (k: string) => request(() => store.get(k)),
                put: (v: unknown, k: string) =>
                  request(() => void store.set(k, v)),
                delete: (k: string) => request(() => void store.delete(k)),
                getAllKeys: () => request(() => [...store.keys()]),
              };
            },
          }),
        };
      }),
  };
  return factory as unknown as IDBFactory & { connections: number };
}
