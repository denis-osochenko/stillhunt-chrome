import type { BrowserContext, Route } from "@playwright/test";
import type { TrackerTables } from "../../src/tracker/parse";
import { createFakeSheetsApi } from "../../test/fakes/sheets/api";

/**
 * Stands in for Google: the requests of the service worker to Sheets and Drive are answered by the
 * fake Sheets API of the unit tests. Every other request stays aborted (see fixtures.ts).
 */
export class Google {
  private readonly api: ReturnType<typeof createFakeSheetsApi>;
  /** How long every answer takes. */
  delayMs = 0;
  /** No request gets through. */
  offline = false;

  constructor(tables: TrackerTables) {
    this.api = createFakeSheetsApi(tables);
  }

  async install(context: BrowserContext): Promise<void> {
    const answer = (route: Route) => this.answer(route);
    await context.route("https://sheets.googleapis.com/**", answer);
    await context.route("https://www.googleapis.com/drive/**", answer);
  }

  private async answer(route: Route): Promise<void> {
    if (this.offline) return route.abort("internetdisconnected");
    const request = route.request();
    const body = request.postData();
    const response = await this.api.fetch(request.url(), {
      method: request.method(),
      headers: await request.allHeaders(),
      ...(body === null ? {} : { body }),
    });
    const text = await response.text();
    if (this.delayMs > 0) await new Promise((r) => setTimeout(r, this.delayMs));
    await route.fulfill({
      status: response.status,
      contentType: "application/json",
      body: text,
    });
  }

  /** The id of the spreadsheet it serves. */
  get sheetId(): string {
    return this.api.spreadsheetId;
  }
  /** The stored cells of the My details tab. */
  get details(): TrackerTables["details"] {
    return this.api.tables().details;
  }
  /** The requests of every write so far, in order. */
  get writes(): object[] {
    return this.api.calls
      .filter((c) => c.path.endsWith(":batchUpdate"))
      .flatMap((c) => (c.body as { requests: object[] }).requests);
  }
}
