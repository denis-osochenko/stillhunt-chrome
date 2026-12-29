/**
 * An in-memory stand-in for the Google Sheets API v4 and Drive API v3 calls the extension makes,
 * written from the API's documentation and independent of the product code.
 *
 * It lives in the test process and answers the service worker's own requests through `context.route`,
 * so its data survives a worker restart. Only the token is stubbed inside the worker.
 * A request it does not know is answered 400 and kept in `problems`, which the fixture requires to be empty.
 */
import type { BrowserContext, Route, Worker } from "@playwright/test";
import {
  ApiError,
  type CellData,
  type CellInput,
  type ExtendedValue,
  type Json,
  type Sheet,
  type Spreadsheet,
  grid,
  inputCell,
  newSheet,
  render,
  setCell,
  trimmed,
  valueRange,
} from "./google/sheets-model";
import { getSpreadsheet, sheetProperties } from "./google/sheets-read";
import { UnknownRequest, batchUpdate, splice } from "./google/sheets-batch";

export const TOKEN = "e2e-token";

// --- What a test sees ---

/** One tab, read and edited as a user would by hand. */
export class FakeTab {
  constructor(private readonly sheet: Sheet) {}

  /** The text the tab shows: trailing empty cells and rows cut, then each row padded to `width`. */
  rows(width = 0): string[][] {
    const s = this.sheet;
    const area = { sheet: s, r0: 0, r1: s.cells.length, c0: 0, c1: 50 };
    return trimmed(grid(area, (c) => render(c, "FORMATTED_VALUE"))).map(
      (row) => [
        ...row.map(String),
        ...Array<string>(Math.max(0, width - row.length)).fill(""),
      ],
    );
  }

  /** What a cell was given: `{ stringValue }`, `{ formulaValue }`, ... (0-based). */
  enteredValue(row: number, column: number): ExtendedValue | undefined {
    return this.sheet.cells[row]?.[column]?.userEnteredValue;
  }

  /** Adds a row below the last one, as a user does in the sheet. */
  addRow(values: CellInput[]): void {
    this.sheet.cells.push(values.map(inputCell));
  }

  deleteRow(row: number): void {
    splice(this.sheet, "ROWS", row, 1, []);
  }
}

export class FakeGoogle {
  private readonly books = new Map<string, Spreadsheet>();
  private created = 0;
  /** Requests the stand-in does not know. The fixture fails a test that leaves any here. */
  readonly problems: string[] = [];

  /** A spreadsheet with these tabs, each a table of values. */
  addSpreadsheet(
    id: string,
    title: string,
    tabs: Record<string, CellInput[][]>,
  ): void {
    const sheets = Object.entries(tabs).map(([name, table], i) => {
      const sheet = newSheet(i, name);
      sheet.cells = table.map((row) => row.map(inputCell));
      return sheet;
    });
    this.books.set(id, { id, title, sheets });
  }

  /** The tab of that title, or undefined. */
  tab(id: string, title: string): FakeTab | undefined {
    const sheet = this.books.get(id)?.sheets.find((s) => s.title === title);
    return sheet && new FakeTab(sheet);
  }

  /**
   * Answers the worker's requests to Google and gives it a token. A worker that
   * Playwright reports as new gets the token too. One stopped over the debugging protocol is not
   * reported: it stays signed out.
   */
  async install(context: BrowserContext, worker: Worker): Promise<void> {
    await context.route(/^https:\/\/(sheets|www)\.googleapis\.com\//, (route) =>
      this.answer(route),
    );
    const stubToken = (w: Worker) =>
      w.evaluate((token) => {
        const { identity } = (
          globalThis as unknown as {
            chrome: { identity: Record<string, unknown> };
          }
        ).chrome;
        identity["getAuthToken"] = () =>
          Promise.resolve({ token, grantedScopes: [] });
      }, TOKEN);
    await stubToken(worker);
    context.on("serviceworker", (w) => void stubToken(w).catch(() => {}));
  }

  private async answer(route: Route): Promise<void> {
    const request = route.request();
    const url = new URL(request.url());
    const headers = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Headers": "Authorization, Content-Type",
      "Access-Control-Allow-Methods": "GET, POST, PATCH",
    };
    if (request.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    let status = 200;
    let body: unknown;
    try {
      if (request.headers()["authorization"] !== `Bearer ${TOKEN}`)
        throw new ApiError("Invalid Credentials", 401);
      body = this.call(
        request.method(),
        url,
        (request.postDataJSON() ?? {}) as Json,
      );
    } catch (e) {
      status = e instanceof ApiError ? e.status : 500;
      const message = e instanceof Error ? e.message : String(e);
      if (!(e instanceof ApiError) || e instanceof UnknownRequest)
        this.problems.push(`${request.method()} ${url.pathname}: ${message}`);
      body = { error: { code: status, message } };
    }
    await route.fulfill({ status, headers, json: body });
  }

  private book(id: string): Spreadsheet {
    const book = this.books.get(decodeURIComponent(id));
    if (!book) throw new ApiError("Requested entity was not found.", 404);
    return book;
  }

  private call(method: string, url: URL, body: Json): unknown {
    const at = `${method} ${url.host}${url.pathname}`;
    const sheets = "sheets.googleapis.com/v4/spreadsheets";
    const drive =
      /^(GET|PATCH) www\.googleapis\.com\/drive\/v3\/files\/([^/]+)$/;
    const mode = url.searchParams.get("valueRenderOption") ?? "FORMATTED_VALUE";
    let m: RegExpExecArray | null;
    if (at === `POST ${sheets}`) return this.create(body);
    if ((m = drive.exec(at))) {
      const book = this.book(m[2] as string);
      return m[1] === "PATCH"
        ? { id: book.id }
        : { capabilities: { canEdit: true } };
    }
    if (!at.includes(sheets)) throw new UnknownRequest("unknown address");
    const path = url.pathname.slice("/v4/spreadsheets/".length);
    if (method === "GET" && (m = /^([^/:]+)$/.exec(path)))
      return getSpreadsheet(this.book(m[1] as string), url.searchParams);
    if (method === "GET" && (m = /^([^/]+)\/values:batchGet$/.exec(path))) {
      const book = this.book(m[1] as string);
      return {
        spreadsheetId: book.id,
        valueRanges: url.searchParams
          .getAll("ranges")
          .map((r) => valueRange(book, r, mode)),
      };
    }
    if (method === "GET" && (m = /^([^/]+)\/values\/([^/]+)$/.exec(path)))
      return valueRange(
        this.book(m[1] as string),
        decodeURIComponent(m[2] as string),
        mode,
      );
    if (method === "POST" && (m = /^([^/:]+):batchUpdate$/.exec(path)))
      return batchUpdate(this.book(m[1] as string), body["requests"] as Json[]);
    throw new UnknownRequest("unknown address");
  }

  /** spreadsheets.create */
  private create(body: Json): Json {
    const wanted = body as {
      properties?: { title?: string };
      sheets?: {
        properties?: {
          sheetId?: number;
          title?: string;
          gridProperties?: Partial<Sheet>;
        };
        data?: {
          startRow?: number;
          startColumn?: number;
          rowData?: { values?: CellData[] }[];
        }[];
      }[];
    };
    const id = `created${++this.created}`;
    const sheets = (wanted.sheets ?? [{}]).map((s, i) => {
      const p = s.properties ?? {};
      const sheet = newSheet(
        p.sheetId ?? 1000 + i,
        p.title ?? `Sheet${i + 1}`,
        p.gridProperties,
      );
      for (const d of s.data ?? [])
        d.rowData?.forEach((row, r) =>
          row.values?.forEach((cell, c) =>
            setCell(
              sheet,
              (d.startRow ?? 0) + r,
              (d.startColumn ?? 0) + c,
              structuredClone(cell),
            ),
          ),
        );
      return sheet;
    });
    const title = wanted.properties?.title ?? "Untitled spreadsheet";
    this.books.set(id, { id, title, sheets });
    return {
      spreadsheetId: id,
      properties: { title },
      sheets: sheets.map((s, i) => ({ properties: sheetProperties(s, i) })),
    };
  }
}
