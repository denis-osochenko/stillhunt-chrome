/** The few IndexedDB calls `platform/file-handles.ts` makes, in memory. Values are kept as they are: a fake handle cannot be cloned. */
export function fakeIndexedDb(): {
  indexedDB: IDBFactory;
  data: Map<string, unknown>;
} {
  const data = new Map<string, unknown>();
  let created = false;

  function request<T>(value: () => T, tx?: { pending: number }): IDBRequest<T> {
    const r = { onsuccess: null, onerror: null } as unknown as IDBRequest<T>;
    if (tx) tx.pending += 1;
    queueMicrotask(() => {
      Object.assign(r, { result: value() });
      r.onsuccess?.(new Event("success"));
      if (tx) tx.pending -= 1;
    });
    return r;
  }

  function transaction(): IDBTransaction {
    const state = { pending: 0 };
    const tx = { oncomplete: null, onabort: null, error: null };
    // Commits once no request is waiting, as the real one does.
    const settle = (): void => {
      setTimeout(() => {
        if (state.pending > 0) settle();
        else (tx.oncomplete as (() => void) | null)?.();
      }, 0);
    };
    settle();
    const store = {
      get: (k: string) => request(() => data.get(k), state),
      put: (v: unknown, k: string) => request(() => data.set(k, v), state),
      delete: (k: string) => request(() => data.delete(k), state),
      getAllKeys: () => request(() => [...data.keys()], state),
    };
    return Object.assign(tx, {
      objectStore: () => store,
    }) as unknown as IDBTransaction;
  }

  const db = {
    createObjectStore: () => {
      created = true;
    },
    transaction: () => {
      if (!created) throw new Error("No object store");
      return transaction();
    },
    close: () => {},
  };
  const factory = {
    open: () => {
      const r = { onsuccess: null, onerror: null, onupgradeneeded: null };
      const typed = r as unknown as IDBOpenDBRequest;
      queueMicrotask(() => {
        Object.assign(r, { result: db });
        if (!created)
          typed.onupgradeneeded?.(new Event("up") as IDBVersionChangeEvent);
        typed.onsuccess?.(new Event("success"));
      });
      return typed;
    },
  };
  return { indexedDB: factory as unknown as IDBFactory, data };
}
