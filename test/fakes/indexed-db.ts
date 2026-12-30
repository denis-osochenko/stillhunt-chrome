/** The little of IndexedDB the file handles need: one database, stores without key paths, requests that answer later. */
type Listener = (() => void) | null;

class FakeRequest {
  onsuccess: Listener = null;
  onerror: Listener = null;
  onupgradeneeded: Listener = null;
  result: unknown = undefined;
  error: Error | null = null;
}

export class FakeIndexedDb {
  readonly stores = new Map<string, Map<string, unknown>>();
  opened = 0;
  /** The next `open` fails with it. */
  failOpen: Error | undefined;
  /** Closes the connection as the browser does when storage is cleared. */
  close: () => void = () => undefined;

  open(): FakeRequest {
    this.opened++;
    const request = new FakeRequest();
    const fail = this.failOpen;
    this.failOpen = undefined;
    const db = {
      onclose: null as Listener,
      createObjectStore: (name: string) => this.stores.set(name, new Map()),
      transaction: (name: string) => this.transaction(name),
    };
    this.close = () => db.onclose?.();
    queueMicrotask(() => {
      if (fail) {
        request.error = fail;
        request.onerror?.();
        return;
      }
      request.result = db;
      if (this.stores.size === 0) request.onupgradeneeded?.();
      request.onsuccess?.();
    });
    return request;
  }

  /** Completes once a turn passes without a request, as the real one does. */
  private transaction(name: string) {
    const data = this.stores.get(name) as Map<string, unknown>;
    let open = 0;
    let finished = false;
    const tx = {
      oncomplete: null as Listener,
      onabort: null as Listener,
      error: null,
      objectStore: () => store,
    };
    const settle = () =>
      setTimeout(() => {
        if (open > 0 || finished) return;
        finished = true;
        tx.oncomplete?.();
      }, 0);
    const run = (fn: () => unknown): FakeRequest => {
      if (finished) throw new Error("TransactionInactiveError");
      const request = new FakeRequest();
      open++;
      queueMicrotask(() => {
        request.result = fn();
        open--;
        request.onsuccess?.();
        settle();
      });
      return request;
    };
    const store = {
      get: (key: string) => run(() => data.get(key)),
      getAllKeys: () => run(() => [...data.keys()]),
      put: (value: unknown, key: string) => run(() => data.set(key, value)),
      delete: (key: string) => run(() => data.delete(key)),
    };
    settle();
    return tx;
  }
}
