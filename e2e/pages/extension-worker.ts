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

  /**
   * Signs in: the worker gets a token without Google's sign-in window. Chrome forgets it when it stops
   * the worker, so a spec calls this right before it acts.
   */
  async signIn(): Promise<void> {
    await this.worker.evaluate(() => {
      const { identity } = (
        globalThis as unknown as { chrome: { identity: object } }
      ).chrome;
      Object.assign(identity, {
        getAuthToken: async () => ({ token: "e2e", grantedScopes: [] }),
      });
    });
  }

  /** Writes the per-browser site switches (`sh:siteOn`, storage.session), as the worker does on a revoke. */
  async setSiteOn(record: Record<string, boolean>): Promise<void> {
    await this.set("session", "sh:siteOn", record);
  }

  /**
   * Seeds a configured tracker: the snapshot into storage.local and a Google
   * Sheets backend into storage.sync, so the worker accepts writes against it.
   * Waits first for the two startup writers a seed must not race: the storage
   * migration (stamps sh:version) and the install tab's tracker load, whose
   * NotConfigured snapshot, written last, would replace the seed.
   */
  async seedTracker(
    snapshot: TrackerSnapshot,
    sheetId = E2E_SHEET_ID,
  ): Promise<void> {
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
    await this.set("local", "sh:snapshot", snapshot);
    await this.set("sync", "sh:backend", {
      type: "google-sheets",
      sheetId,
      sheetName: E2E_SHEET_NAME,
    });
  }
}
