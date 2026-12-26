import type { BrowserContext, Worker } from "@playwright/test";
import { createFakeSheetsApi } from "../../test/fakes/sheets/api";
import type { TrackerTables } from "../../src/tracker/parse";
import type { ExtensionWorker } from "./extension-worker";

/**
 * A connected tracker whose Google is the in-memory fake: the service worker's
 * calls to the Google APIs are answered here and its sign-in is stubbed, so the
 * built extension runs its own load and write paths.
 */
export async function connectFakeGoogle(
  context: BrowserContext,
  serviceWorker: Worker,
  worker: ExtensionWorker,
  tables: TrackerTables,
) {
  const api = createFakeSheetsApi(tables);
  const state = { offline: false };
  await context.route(
    /^https:\/\/(sheets|www)\.googleapis\.com\//,
    async (route) => {
      if (state.offline) return route.abort("internetdisconnected");
      const request = route.request();
      const response = await api.fetch(request.url(), {
        method: request.method(),
        headers: await request.allHeaders(),
        body: request.postData(),
      });
      await route.fulfill({
        status: response.status,
        contentType: "application/json",
        headers: { "access-control-allow-origin": "*" },
        body: await response.text(),
      });
    },
  );
  await serviceWorker.evaluate(() => {
    const identity = (
      globalThis as unknown as {
        chrome: { identity: Record<string, unknown> };
      }
    ).chrome.identity;
    identity["getAuthToken"] = async () => ({ token: "e2e" });
    identity["removeCachedAuthToken"] = async () => {};
  });
  await worker.connectTracker(api.spreadsheetId);
  return { api, state };
}
