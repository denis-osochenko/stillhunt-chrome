import { expect, type Worker } from "@playwright/test";
import type { TrackerSnapshot } from "../../src/service/contract/snapshot";

type Area = "local" | "sync" | "session";

/** The tracker every seeded snapshot points at; the backend config matches it. */
export const E2E_SHEET_ID = "e2eSheet0000000000";
export const E2E_SHEET_NAME = "E2E tracker";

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

  /** URLs of the active tabs, one per window. */
  async activeTabUrls(): Promise<string[]> {
    return this.worker.evaluate(async () => {
      const tabs = (
        globalThis as unknown as {
          chrome: {
            tabs: {
              query(q: { active: boolean }): Promise<{ url?: string }[]>;
            };
          };
        }
      ).chrome.tabs;
      return (await tabs.query({ active: true })).map((t) => t.url ?? "");
    });
  }

  /** Writes one key to a storage area; the value must survive the JSON round trip. */
  async set(area: Area, key: string, value: unknown): Promise<void> {
    await this.worker.evaluate(
      async (args: { area: Area; key: string; value: unknown }) => {
        const storage = (
          globalThis as unknown as {
            chrome: {
              storage: Record<
                Area,
                { set(items: Record<string, unknown>): Promise<void> }
              >;
            };
          }
        ).chrome.storage;
        await storage[args.area].set({ [args.key]: args.value });
      },
      { area, key, value },
    );
  }

  /** Removes one key from a storage area. */
  async remove(area: Area, key: string): Promise<void> {
    await this.worker.evaluate(
      async (args: { area: Area; key: string }) => {
        const storage = (
          globalThis as unknown as {
            chrome: {
              storage: Record<Area, { remove(k: string): Promise<void> }>;
            };
          }
        ).chrome.storage;
        await storage[args.area].remove(args.key);
      },
      { area, key },
    );
  }

  /** Writes the per-browser site switches (`sh:siteOn`, storage.session), as the worker does on a revoke. */
  async setSiteOn(record: Record<string, boolean>): Promise<void> {
    await this.set("session", "sh:siteOn", record);
  }

  /**
   * Seeds a configured tracker: the snapshot into storage.local and a Google
   * Sheets backend into storage.sync, so the worker accepts writes against it.
   */
  async seedTracker(snapshot: TrackerSnapshot): Promise<void> {
    await this.started();
    await this.set("local", "sh:snapshot", snapshot);
    await this.setBackend(E2E_SHEET_ID, E2E_SHEET_NAME);
  }

  /** Connects a tracker without a stored copy: the app page that opens next loads it. */
  async connect(sheetId: string, sheetName: string): Promise<void> {
    await this.started();
    await this.setBackend(sheetId, sheetName);
    // Else the page opens on the set-up it asks for, and stays there.
    await this.remove("local", "sh:snapshot");
  }

  private setBackend(sheetId: string, sheetName: string): Promise<void> {
    return this.set("sync", "sh:backend", {
      type: "google-sheets",
      sheetId,
      sheetName,
    });
  }

  /**
   * Waits for the two startup writers a seed must not race: the storage
   * migration (stamps sh:version) and the install tab's tracker load, whose
   * NotConfigured snapshot, written last, would replace the seed.
   */
  private async started(): Promise<void> {
    await expect.poll(() => this.storageGet("local", "sh:version")).toBe(1);
    await expect
      .poll(
        async () =>
          (
            (await this.storageGet("local", "sh:snapshot")) as
              TrackerSnapshot | undefined
          )?.error?.code,
      )
      .toBe("NotConfigured");
  }
}
