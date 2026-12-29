import { CATEGORIES_TITLE, rgbToHex } from "@/tracker/categories";
import { DETAILS_TITLE } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";
import { typedCells } from "../ops/formula-cells";
import type { TrackerDocument } from "../ops/table-ops";
import type { SheetsClient } from "./client";
import {
  CATEGORY_FILL_FIELDS,
  META_FIELDS,
  type CategoryFillsResponse,
  type Metadata,
} from "./api-types";
import {
  findSheet,
  pickMainSheet,
  quoteTitle,
  SETTINGS_TITLE,
  STATUSES_TITLE,
  tablesFromBatchGet,
  type BatchGetResponse,
  type SheetProperties,
  type ValueRange,
} from "./mapping";

export type SideTab = "statuses" | "settings" | "categories";

export const SIDE_TITLES: Record<SideTab, string> = {
  statuses: STATUSES_TITLE,
  settings: SETTINGS_TITLE,
  categories: CATEGORIES_TITLE,
};

/** A batchUpdate the API refused (Unknown); `retryStale` may run the write once more. */
class WriteRejected extends TrackerError {
  constructor(message: string, status: number | undefined) {
    super("Unknown", message, undefined, status);
  }
}

/** One fresh read of the spreadsheet: tab ids plus the three tables. */
export interface State {
  main: SheetProperties;
  tabs: Partial<Record<SideTab, SheetProperties>>;
  sheetIds: Set<number>;
  doc: TrackerDocument;
  /** Categories seed already queued in this batch. */
  categoriesSeeded?: boolean;
}

/** The My details tab; a spreadsheet whose main tab has that title has none. */
function detailsSheet(
  sheets: readonly { properties: SheetProperties }[],
  main: SheetProperties | undefined,
): SheetProperties | undefined {
  const found = findSheet(sheets, DETAILS_TITLE)?.properties;
  return found?.sheetId === main?.sheetId ? undefined : found;
}

export const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** The spreadsheet's API path, client and metadata cache: reads and writes go through here. */
export class SheetSession {
  private meta: Metadata | undefined;

  constructor(
    readonly client: SheetsClient,
    private readonly spreadsheetId: string,
  ) {}

  get path(): string {
    return `spreadsheets/${encodeURIComponent(this.spreadsheetId)}`;
  }

  private async metadata(fresh: boolean): Promise<Metadata> {
    if (fresh || this.meta === undefined) {
      this.meta = await this.client.get<Metadata>(this.path, {
        fields: META_FIELDS,
      });
    }
    return this.meta;
  }

  /**
   * Metadata (cached unless `freshMeta`) plus one values:batchGet of all tabs that exist.
   * With `formulas`, a FORMULA-render read of the main tab runs in parallel and fills `doc.formulas` (board HLD §8.3).
   * A failed formula read leaves the set empty, except with "strict" (writes): then the error fails the read, so no write can overwrite a formula.
   * With `typed`, user-column cells holding a number or boolean fill `doc.typed` with the text the sheet shows, read once more (FORMATTED_VALUE) only when such cells exist; a failed read falls back to the raw text (board HLD §8.3).
   * With `details`, the My details tab is read too, as the text it shows (my-details HLD §2); no other read needs it.
   * With `typed: "marks"`, `doc.typed` marks those cells with their raw text and the shown text is not read: a write needs only the marks.
   */
  async read(
    freshMeta = false,
    opts: {
      formulas?: boolean | "strict";
      typed?: boolean | "marks";
      details?: boolean;
    } = {},
  ): Promise<State> {
    const cached = !freshMeta && this.meta !== undefined;
    const meta = await this.metadata(freshMeta);
    const sheets = meta.sheets ?? [];
    const main = pickMainSheet(sheets)?.properties;
    if (main === undefined)
      throw new TrackerError("SchemaInvalid", "The spreadsheet has no sheets.");
    const tabs: State["tabs"] = {};
    const statuses = findSheet(sheets, STATUSES_TITLE)?.properties;
    const settings = findSheet(sheets, SETTINGS_TITLE)?.properties;
    if (statuses && statuses.sheetId !== main.sheetId) tabs.statuses = statuses;
    const categories = findSheet(sheets, CATEGORIES_TITLE)?.properties;
    if (settings && settings.sheetId !== main.sheetId) tabs.settings = settings;
    if (categories && categories.sheetId !== main.sheetId)
      tabs.categories = categories;
    const details = opts.details ? detailsSheet(sheets, main) : undefined;
    // The tab may have been added since the metadata was cached; without it nothing would fail.
    if (opts.details && details === undefined && cached)
      return this.read(true, opts);
    const ranges = [main, tabs.statuses, tabs.settings, tabs.categories]
      .filter((s): s is SheetProperties => s !== undefined)
      .map((s) => quoteTitle(s.title));
    let resp: BatchGetResponse;
    let formulas: Set<string> | undefined;
    let detailCells: Cell[][] | undefined;
    try {
      [resp, formulas, detailCells] = await Promise.all([
        this.client.get<BatchGetResponse>(`${this.path}/values:batchGet`, {
          ranges,
          valueRenderOption: "UNFORMATTED_VALUE",
          dateTimeRenderOption: "SERIAL_NUMBER",
        }),
        opts.formulas
          ? this.readFormulas(main, opts.formulas === "strict")
          : undefined,
        details ? this.readText(details) : undefined,
      ]);
    } catch (e) {
      // A tab renamed or deleted since the metadata was cached: refresh once.
      if (cached && e instanceof TrackerError && e.code === "Unknown")
        return this.read(true, opts);
      throw e;
    }
    const t = tablesFromBatchGet(resp);
    const typed = opts.typed ? typedCells(t.main) : undefined;
    if (typed && typed.size > 0 && opts.typed !== "marks")
      await this.readShown(main, typed);
    const categoryTable = t.categories ?? [];
    if (tabs.categories !== undefined)
      await this.applyCategoryFills(tabs.categories, categoryTable);
    return {
      main,
      tabs,
      sheetIds: new Set(sheets.map((s) => s.properties.sheetId)),
      doc: {
        tables: {
          main: t.main,
          statuses: t.statuses ?? [],
          settings: t.settings ?? [],
          categories: categoryTable,
          ...(detailCells ? { details: detailCells } : {}),
        },
        rules: [],
        ...(formulas ? { formulas } : {}),
        ...(typed && typed.size > 0 ? { typed } : {}),
      },
    };
  }

  /** A fresh read of the My details tab alone, for a change to it (my-details HLD §3): the tab list first, the cells last. */
  async readDetails(): Promise<{
    sheet: SheetProperties | undefined;
    /** A free id for the tab when it is missing. */
    newSheetId: number;
    table: Cell[][] | undefined;
  }> {
    const sheets = (await this.metadata(true)).sheets ?? [];
    const sheet = detailsSheet(sheets, pickMainSheet(sheets)?.properties);
    return {
      sheet,
      newSheetId: Math.max(0, ...sheets.map((s) => s.properties.sheetId)) + 1,
      table: sheet ? await this.readText(sheet) : undefined,
    };
  }

  /** All cells of a tab as the text it shows. */
  private async readText(sheet: SheetProperties): Promise<Cell[][]> {
    const resp = await this.client.get<ValueRange>(
      `${this.path}/values/${encodeURIComponent(quoteTitle(sheet.title))}`,
      { valueRenderOption: "FORMATTED_VALUE" },
    );
    return resp.values ?? [];
  }

  /** Replaces the raw text of `typed` with what the main tab shows; a failed request keeps the raw text (board HLD §8.3). */
  private async readShown(
    main: SheetProperties,
    typed: Map<string, string>,
  ): Promise<void> {
    try {
      const values = await this.readText(main);
      for (const key of typed.keys()) {
        const [r, c] = key.split(":").map(Number);
        const shown = values[r as number]?.[c as number];
        if (shown !== undefined && shown !== null)
          typed.set(key, String(shown));
      }
    } catch (e) {
      console.warn("Could not read the sheet's displayed values", e);
    }
  }

  /** "row:col" of the main tab's formula cells; a failed request leaves the set empty (board HLD §8.3). */
  private async readFormulas(
    main: SheetProperties,
    strict: boolean,
  ): Promise<Set<string>> {
    const found = new Set<string>();
    try {
      const resp = await this.client.get<ValueRange>(
        `${this.path}/values/${encodeURIComponent(quoteTitle(main.title))}`,
        { valueRenderOption: "FORMULA" },
      );
      (resp.values ?? []).forEach((row, r) =>
        row.forEach((cell, c) => {
          if (typeof cell === "string" && cell.startsWith("="))
            found.add(`${r}:${c}`);
        }),
      );
    } catch (e) {
      if (strict) throw e;
      console.warn("Could not read the sheet formulas", e);
      found.clear();
    }
    return found;
  }

  /**
   * Replaces column B (rows 2..) of the in-memory Categories table with the
   * hex of each Color cell's fill; the cell text is never used or written back.
   */
  private async applyCategoryFills(
    tab: SheetProperties,
    table: Cell[][],
  ): Promise<void> {
    const resp = await this.client.get<CategoryFillsResponse>(this.path, {
      ranges: `${quoteTitle(tab.title)}!B2:B`,
      fields: CATEGORY_FILL_FIELDS,
    });
    const fills = resp.sheets?.[0]?.data?.[0]?.rowData ?? [];
    for (let i = 1; i < table.length; i++) {
      const row = (table[i] ??= []);
      while (row.length < 2) row.push(null);
      row[1] =
        rgbToHex(fills[i - 1]?.values?.[0]?.effectiveFormat?.backgroundColor) ??
        "";
    }
  }

  async batchUpdate(requests: object[], structural = false): Promise<void> {
    if (requests.length === 0) return;
    try {
      await this.client.post(`${this.path}:batchUpdate`, { requests });
    } catch (e) {
      if (e instanceof TrackerError && e.code === "Unknown")
        throw new WriteRejected(e.message, e.status);
      throw e;
    }
    if (structural) this.meta = undefined;
  }

  /**
   * Runs a write; if the batchUpdate is rejected (400, e.g. "No grid with id"
   * after a tab was deleted and recreated) while the metadata came from cache,
   * drops the cache and runs the whole write once more on a fresh read.
   */
  async retryStale<T>(op: () => Promise<T>): Promise<T> {
    const cached = this.meta !== undefined;
    try {
      return await op();
    } catch (e) {
      // Only a 400 can mean a stale sheetId; a 403 or other refusal will not change.
      if (!cached || !(e instanceof WriteRejected) || e.status !== 400) throw e;
      this.meta = undefined;
      return op();
    }
  }
}
