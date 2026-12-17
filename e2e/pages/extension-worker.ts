import type { Worker } from "@playwright/test";

type Area = "local" | "sync" | "session";

/** Runs code in the extension's service worker: storage reads and background event handlers. */
export class ExtensionWorker {
  constructor(private readonly worker: Worker) {}

  /** Reads one key from a storage area; the value is `undefined` when the key is absent. */
  async storageGet(area: Area, key: string): Promise<unknown> {
    return this.worker.evaluate(
      async (query: { area: Area; key: string }) => {
        const storage = (
          globalThis as unknown as {
            chrome: {
              storage: Record<
                Area,
                { get(k: string): Promise<Record<string, unknown>> }
              >;
            };
          }
        ).chrome.storage;
        return (await storage[query.area].get(query.key))[query.key];
      },
      { area, key },
    );
  }

  /** Runs the click handler the background registered for the toolbar action. */
  async dispatchActionClick(): Promise<void> {
    await this.worker.evaluate(() =>
      (
        globalThis as unknown as {
          chrome: { action: { onClicked: { dispatch(): void } } };
        }
      ).chrome.action.onClicked.dispatch(),
    );
  }
}
