/** The few calls of IndexedDB the file store makes, over plain maps; values are kept as they are, not cloned. */
export function fakeIndexedDb(): IDBFactory {
  const dbs = new Map<string, Map<string, Map<IDBValidKey, unknown>>>();
  const request = <T>(result: () => T, after?: () => void) => {
    const req = { result: undefined as T, onsuccess: null, onerror: null };
    queueMicrotask(() => {
      req.result = result();
      after?.();
      (req.onsuccess as (() => void) | null)?.();
    });
    return req as unknown as IDBRequest<T>;
  };
  const store = (data: Map<IDBValidKey, unknown>) => ({
    get: (k: IDBValidKey) => request(() => data.get(k)),
    getAllKeys: () => request(() => [...data.keys()]),
    put: (v: unknown, k: IDBValidKey) => {
      data.set(k, v);
      return request(() => k);
    },
    delete: (k: IDBValidKey) => {
      data.delete(k);
      return request(() => undefined);
    },
  });
  return {
    open(name: string) {
      const isNew = !dbs.has(name);
      const stores =
        dbs.get(name) ?? new Map<string, Map<IDBValidKey, unknown>>();
      dbs.set(name, stores);
      const db = {
        createObjectStore: (s: string) => {
          stores.set(s, new Map());
        },
        transaction: (s: string) => {
          const tx = {
            objectStore: () => store(stores.get(s) ?? new Map()),
            oncomplete: null as (() => void) | null,
          };
          setTimeout(() => tx.oncomplete?.(), 0);
          return tx;
        },
        close: () => {},
      };
      const req = request(
        () => db,
        () => {
          if (isNew)
            (
              req as unknown as { onupgradeneeded: (() => void) | null }
            ).onupgradeneeded?.();
        },
      );
      return req;
    },
  } as unknown as IDBFactory;
}
