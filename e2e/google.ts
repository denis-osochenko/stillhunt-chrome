import type { BrowserContext, Route } from "@playwright/test";
import { createFakeSheetsApi } from "../test/fakes/sheets/api";
import type { TrackerTables } from "../src/tracker/parse";
import type { ExtensionWorker } from "./pages/extension-worker";

/** How Google answers a request: `lost` does the write and drops the answer. */
type Mode = "up" | "down" | "lost" | "view-only" | "held";

const TITLE = "My details";

/**
 * A stand-in for Google: the extension's own requests to the Sheets and Drive APIs are answered by
 * the fake API of the unit tests, and the sign-in token by a stub. The extension is not told.
 */
export class FakeGoogle {
  private mode: Mode = "up";
  private release: () => void = () => {};
  private released: Promise<void> = Promise.resolve();
  private held = 0;
  private readonly api: ReturnType<typeof createFakeSheetsApi>;

  constructor(
    private readonly worker: ExtensionWorker,
    details?: string[][],
  ) {
    const tables: TrackerTables = {
      main: [
        ["Company", "Title", "Status"],
        ["Acme", "Engineer", "Applied"],
      ],
      ...(details ? { details } : {}),
    };
    this.api = createFakeSheetsApi(tables);
  }

  /** Answers the extension's requests from now on and connects it to the fake's tracker. */
  async connect(context: BrowserContext): Promise<void> {
    await context.route(/^https:\/\/(sheets|www)\.googleapis\.com\//, (route) =>
      this.answer(route),
    );
    await this.worker.stubToken("e2e-token");
    await this.worker.connectTracker(this.api.spreadsheetId, "Job tracker");
  }

  /** Connects the same tracker once more, after a disconnect. */
  async reconnect(): Promise<void> {
    await this.worker.connectTracker(this.api.spreadsheetId, "Job tracker");
  }

  private async answer(route: Route): Promise<void> {
    const request = route.request();
    const write = request.method() !== "GET";
    if (this.mode === "down") return route.abort("internetdisconnected");
    if (this.mode === "view-only" && write)
      return route.fulfill({ status: 403, json: { error: { code: 403 } } });
    if (this.mode === "held") {
      this.held++;
      await this.released;
      this.held--;
    }
    const body = request.postData();
    const response = await this.api.fetch(request.url(), {
      method: request.method(),
      headers: await request.allHeaders(),
      ...(body === null ? {} : { body }),
    });
    if (this.mode === "lost" && write) return route.abort("connectionreset");
    return route.fulfill({
      status: response.status,
      contentType: "application/json",
      body: await response.text(),
    });
  }

  /**
   * `down`: no connection. `lost`: writes are done, their answers do not arrive.
   * `held`: nothing is answered until the next `set`. `view-only`: writes are refused.
   */
  set(mode: Mode): void {
    this.release();
    if (mode === "held")
      this.released = new Promise((done) => {
        this.release = done;
      });
    this.mode = mode;
    this.api.setCanEdit(this.api.spreadsheetId, mode !== "view-only");
  }

  /** Requests that wait for the end of `held`. */
  waiting(): number {
    return this.held;
  }

  /** The My details tab as text, without blank ends; null when the sheet has none. */
  details(id?: string): string[][] | null {
    const rows = this.api.tables(id).details;
    if (!rows) return null;
    return rows.map((r) => {
      const cells = r.map((c) => String(c ?? ""));
      while (cells.at(-1) === "") cells.pop();
      return cells;
    });
  }

  /** The rows of the main tab, as text. */
  jobs(): string[][] {
    return this.api.tables().main.map((r) => r.map((c) => String(c ?? "")));
  }

  /** Edits the tab as somebody would in the sheet. */
  edit(change: (rows: unknown[][]) => void): void {
    change(this.api.sheet(TITLE).values);
  }

  /** Write requests sent so far to the My details tab, by kind. */
  detailWrites(): string[] {
    const id = this.api.sheetTitles().includes(TITLE)
      ? this.api.sheetId(TITLE)
      : null;
    return this.api.calls
      .filter((c) => c.path.endsWith(":batchUpdate"))
      .flatMap((c) => (c.body as { requests: object[] }).requests)
      .filter((r) => JSON.stringify(r).includes(`"sheetId":${id}`))
      .map((r) => Object.keys(r)[0] ?? "");
  }
}
