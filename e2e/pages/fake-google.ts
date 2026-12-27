import type { BrowserContext, Worker } from "@playwright/test";
import {
  createFakeSheetsApi,
  type FakeSheetsApi,
} from "../../test/fakes/sheets/api";
import type { TrackerTables } from "../../src/tracker/parse";

const API =
  /^https:\/\/(sheets\.googleapis\.com\/v4|www\.googleapis\.com\/drive\/v3)\//;

/** Google as the extension sees it: a signed-in account and one spreadsheet, kept in this process. */
export class FakeGoogle {
  readonly sheets: FakeSheetsApi;
  /** Requests fail as without a network while true. */
  offline = false;

  constructor(tables: TrackerTables) {
    this.sheets = createFakeSheetsApi(tables);
  }

  /** Answers the worker's token and API requests from now on. */
  async install(context: BrowserContext, worker: Worker): Promise<void> {
    await context.route(API, async (route) => {
      if (this.offline) return route.abort("internetdisconnected");
      const request = route.request();
      const body = request.postData();
      const response = await this.sheets.fetch(request.url(), {
        method: request.method(),
        headers: request.headers(),
        ...(body === null ? {} : { body }),
      });
      return route.fulfill({
        status: response.status,
        contentType: "application/json",
        body: await response.text(),
      });
    });
    await worker.evaluate(() => {
      const { chrome } = globalThis as unknown as {
        chrome: { identity: Record<string, unknown> };
      };
      chrome.identity["getAuthToken"] = async () => ({ token: "e2e-token" });
    });
  }

  /** The rows of the My details tab without trailing blank cells; undefined without the tab. */
  details(): string[][] | undefined {
    return this.sheets.tables().details?.map((row) => {
      const cells = row.map((cell) => String(cell ?? ""));
      return cells.slice(0, cells.findLastIndex((c) => c !== "") + 1);
    });
  }
}
