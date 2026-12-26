import type { BrowserContext, Worker } from "@playwright/test";
import type { TrackerTables } from "../../src/tracker/parse";
import {
  createFakeSheetsApi,
  type FakeSheetsApi,
} from "../../test/fakes/sheets/api";
import type { ExtensionWorker } from "./extension-worker";

const API_HOSTS = ["sheets.googleapis.com", "www.googleapis.com"];
export const GOOGLE_SHEET_NAME = "E2E tracker";

/**
 * Google, played by the fake Sheets API of the unit tests: signed in, with one spreadsheet that the
 * extension reads and writes through its real client. `api` shows what is in the sheet.
 */
export class FakeGoogle {
  readonly api: FakeSheetsApi;
  private online = true;
  private delay = 0;
  private losing: string | undefined;

  constructor(
    private readonly context: BrowserContext,
    private readonly serviceWorker: Worker,
    private readonly worker: ExtensionWorker,
    tables: TrackerTables,
  ) {
    this.api = createFakeSheetsApi(tables, { title: GOOGLE_SHEET_NAME });
  }

  /** Signs in and answers the API calls; a test connects a tracker with `connect` or in onboarding. */
  async start(): Promise<void> {
    await this.serviceWorker.evaluate(() => {
      const { identity } = (
        globalThis as unknown as {
          chrome: { identity: { getAuthToken: unknown } };
        }
      ).chrome;
      identity.getAuthToken = () =>
        Promise.resolve({ token: "e2e-token", grantedScopes: [] });
    });
    await this.context.route(
      (url) => API_HOSTS.includes(url.hostname),
      async (route) => {
        if (!this.online) return route.abort("internetdisconnected");
        if (this.delay > 0) await new Promise((r) => setTimeout(r, this.delay));
        const request = route.request();
        const response = await this.api.fetch(request.url(), {
          method: request.method(),
          headers: request.headers(),
          body: request.postData(),
        });
        if (
          this.losing !== undefined &&
          request.postData()?.includes(`"${this.losing}"`)
        ) {
          this.losing = undefined;
          this.online = false;
          return route.abort("connectionreset");
        }
        return route.fulfill({
          status: response.status,
          contentType: "application/json",
          body: await response.text(),
        });
      },
    );
  }

  /** Makes the spreadsheet the connected tracker. */
  async connect(): Promise<void> {
    await this.worker.startedUp();
    await this.worker.set("sync", "sh:backend", {
      type: "google-sheets",
      sheetId: this.api.spreadsheetId,
      sheetName: GOOGLE_SHEET_NAME,
    });
    // The copy stored at start-up says that no tracker is connected.
    await this.worker.remove("local", "sh:snapshot");
  }

  /** The user may only view the spreadsheet, and the extension has found that out. */
  async makeViewOnly(): Promise<void> {
    this.api.setCanEdit(this.api.spreadsheetId, false);
    await this.worker.set("local", "sh:access", {
      target: `google-sheets:${this.api.spreadsheetId}`,
      access: "read-only",
      checkedAt: Date.now(),
    });
  }

  /** Every call to Google takes at least this long. */
  setDelay(ms: number): void {
    this.delay = ms;
  }

  /** While offline every call to Google fails before it is sent. */
  setOnline(online: boolean): void {
    this.online = online;
  }

  /** The next write with this kind of request reaches the spreadsheet, but the connection drops before its answer arrives. */
  loseAnswerTo(kind: string): void {
    this.losing = kind;
  }

  /**
   * The My details tab as rows of text, without trailing blank cells; undefined when there is no such
   * tab. Of the spreadsheet given at the start, or of the one with this id.
   */
  details(id?: string): string[][] | undefined {
    return this.api.tables(id).details?.map((row) => {
      const cells = row.map((c) => String(c ?? ""));
      while (cells.at(-1) === "") cells.pop();
      return cells;
    });
  }

  /** Deletes a detail's row in the sheet, as the user would by hand. */
  async deleteDetailRow(name: string): Promise<void> {
    const startIndex = (this.details() ?? []).findIndex((r) => r[0] === name);
    const range = {
      sheetId: this.api.sheetId("My details"),
      dimension: "ROWS",
      startIndex,
      endIndex: startIndex + 1,
    };
    const response = await this.api.fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${this.api.spreadsheetId}:batchUpdate`,
      {
        method: "POST",
        headers: { Authorization: "Bearer user" },
        body: JSON.stringify({ requests: [{ deleteDimension: { range } }] }),
      },
    );
    if (!response.ok) throw new Error(await response.text());
  }

  /** The id of the spreadsheet the extension is connected to. */
  async connectedId(): Promise<string | undefined> {
    const config = await this.worker.storageGet("sync", "sh:backend");
    return (config as { sheetId?: string } | undefined)?.sheetId;
  }

  /** The kinds of request sent in write calls so far, in order. */
  writes(): string[] {
    return this.api.calls
      .filter((c) => c.path.endsWith(":batchUpdate"))
      .flatMap((c) => (c.body as { requests: object[] }).requests)
      .flatMap((r) => Object.keys(r));
  }
}
