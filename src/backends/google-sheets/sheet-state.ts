import { CATEGORIES_TITLE, rgbToHex } from "@/tracker/categories";
import { detailColumns, DETAILS_TITLE } from "@/tracker/details";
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

export type SideTab = "statuses" | "settings" | "categories" | "details";

export const SIDE_TITLES: Record<SideTab, string> = {
  statuses: STATUSES_TITLE,
  settings: SETTINGS_TITLE,
  categories: CATEGORIES_TITLE,
  details: DETAILS_TITLE,
};

/** A batchUpdate the API refused (Unknown); `retryStale` may run the write once more. */
class WriteRejected extends TrackerError {
  constructor(message: string, status: number | undefined) {
    super("Unknown", message, undefined, status);
  }
}

/** One fresh read of the spreadsheet: tab ids plus the tables. */
export interface State {
  main: SheetProperties;
  tabs: Partial<Record<SideTab, SheetProperties>>;
  sheetIds: Set<number>;
  doc: TrackerDocument;
  /** Categories seed already queued in this batch. */
  categoriesSeeded?: boolean;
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
   * With `typed: "marks"`, `doc.typed` marks those cells with their raw text and the shown text is not read: a write needs only the marks.
   * With `findDetails`, cached metadata without a My details tab is read again: the user or another browser may have added it (my-details HLD §4).
   */
  async read(
    freshMeta = false,
    opts: {
      formulas?: boolean | "strict";
      typed?: boolean | "marks";
      findDetails?: boolean;
    } = {},
  ): Promise<State> {
    const cached = !freshMeta && this.meta !== undefined;
    const meta = await this.metadata(freshMeta);
    const sheets = meta.sheets ?? [];
    const main = pickMainSheet(sheets)?.properties;
    if (main === undefined)
      throw new TrackerError("SchemaInvalid", "The spreadsheet has no sheets.");
    const tabs: State["tabs"] = {};
    for (const tab of Object.keys(SIDE_TITLES) as SideTab[]) {
      const found = findSheet(sheets, SIDE_TITLES[tab])?.properties;
      if (found && found.sheetId !== main.sheetId) tabs[tab] = found;
    }
    if (cached && opts.findDetails && tabs.details === undefined)
      return this.read(true, opts);
    const ranges = [
      main,
      tabs.statuses,
      tabs.settings,
      tabs.categories,
      tabs.details,
    ]
      .filter((s): s is SheetProperties => s !== undefined)
      .map((s) => quoteTitle(s.title));
    let resp: BatchGetResponse;
    let formulas: Set<string> | undefined;
    try {
      [resp, formulas] = await Promise.all([
        this.client.get<BatchGetResponse>(`${this.path}/values:batchGet`, {
          ranges,
          valueRenderOption: "UNFORMATTED_VALUE",
          dateTimeRenderOption: "SERIAL_NUMBER",
        }),
        opts.formulas
          ? this.readFormulas(main, opts.formulas === "strict")
          : undefined,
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
    if (tabs.details !== undefined && t.details !== undefined)
      await this.showDetails(tabs.details, t.details);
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
          ...(t.details !== undefined ? { details: t.details } : {}),
        },
        rules: [],
        ...(formulas ? { formulas } : {}),
        ...(typed && typed.size > 0 ? { typed } : {}),
      },
    };
  }

  /** All values of one tab: formulas as text, or every cell as the sheet shows it. */
  async values(
    tab: SheetProperties,
    render: "FORMULA" | "FORMATTED_VALUE",
  ): Promise<Cell[][]> {
    const resp = await this.client.get<ValueRange>(
      `${this.path}/values/${encodeURIComponent(quoteTitle(tab.title))}`,
      { valueRenderOption: render },
    );
    return resp.values ?? [];
  }

  /**
   * A name or value typed into the sheet may be stored as a number, a date or
   * a boolean: such cells take the text the sheet shows (my-details HLD §4).
   */
  private async showDetails(
    tab: SheetProperties,
    table: Cell[][],
  ): Promise<void> {
    const cols = detailColumns(table);
    const typed = new Map<string, string>();
    table.forEach((row, r) => {
      for (const c of [cols.name, cols.value]) {
        const cell = row[c];
        if (typeof cell === "number" || typeof cell === "boolean")
          typed.set(`${r}:${c}`, String(cell));
      }
    });
    if (typed.size === 0) return;
    await this.readShown(tab, typed);
    for (const [key, shown] of typed) {
      const [r, c] = key.split(":").map(Number);
      (table[r as number] as Cell[])[c as number] = shown;
    }
  }

  /** Replaces the raw text of `typed` with what the tab shows; a failed request keeps the raw text (board HLD §8.3). */
  private async readShown(
    tab: SheetProperties,
    typed: Map<string, string>,
  ): Promise<void> {
    try {
      const values = await this.values(tab, "FORMATTED_VALUE");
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
      (await this.values(main, "FORMULA")).forEach((row, r) =>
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
