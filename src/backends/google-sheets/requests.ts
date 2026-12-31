import {
  CATEGORIES_TITLE,
  categoriesNamesTable,
  SEED_CATEGORIES,
} from "@/tracker/categories";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { DETAILS_TITLE, seedDetailsTable } from "@/tracker/details";
import { localDateToSerial } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import { statusesTable } from "@/tracker/tabs";
import type { LabelDef, LocalDate } from "@/tracker/types";
import { STATUSES_TITLE } from "../ops/tabs";
import type { CellEdit } from "../ops/table-ops";

const DATE_FORMAT = { type: "DATE", pattern: "yyyy-mm-dd" } as const;
/** First data row (1-based) of every tab; row 1 is the header. */
export const FIRST_DATA_ROW = 2;
/** Column (0-based) of the Statuses tab that holds the Category dropdown: B. */
export const CATEGORY_COLUMN = 1;
const HEADER_FILL = "#F1F3F4";
const FROZEN = { frozenRowCount: 1 };

type Json = Record<string, unknown>;

const isLocalDate = (v: unknown): v is LocalDate =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
/** LocalDate strings become serial numbers; anything else is written as is. */
export const toSheetDate = (v: Cell): Cell =>
  isLocalDate(v) ? localDateToSerial(v) : v;

/** The edits as request writes; LocalDate values on date cells become serials. */
export const sheetWrites = (
  edits: CellEdit[],
): Array<{ col: number; value: Cell; date?: boolean }> =>
  edits.map((e) =>
    e.isDate
      ? { col: e.columnIndex, value: toSheetDate(e.value), date: true }
      : { col: e.columnIndex, value: e.value },
  );

function cellData(value: Cell, date: boolean): Json {
  if (value === null || value === "") return {};
  if (typeof value === "number") {
    return date
      ? {
          userEnteredValue: { numberValue: value },
          userEnteredFormat: { numberFormat: DATE_FORMAT },
        }
      : { userEnteredValue: { numberValue: value } };
  }
  if (typeof value === "boolean")
    return { userEnteredValue: { boolValue: value } };
  return { userEnteredValue: { stringValue: value } };
}

export function insertRowRequests(
  sheetId: number,
  cells: Cell[],
  dateCols: number[],
): object[] {
  return [
    {
      insertDimension: {
        range: { sheetId, dimension: "ROWS", startIndex: 1, endIndex: 2 },
        inheritFromBefore: false,
      },
    },
    // Values only, so number formats inherited from the row below stay on non-date cells.
    {
      updateCells: {
        start: { sheetId, rowIndex: 1, columnIndex: 0 },
        rows: [{ values: cells.map((c) => cellData(c, false)) }],
        fields: "userEnteredValue",
      },
    },
    // The date format only on date cells that get a value.
    ...dateCols
      .filter(
        (i) => cells[i] !== undefined && cells[i] !== null && cells[i] !== "",
      )
      .map((i) => ({
        updateCells: {
          start: { sheetId, rowIndex: 1, columnIndex: i },
          rows: [
            { values: [{ userEnteredFormat: { numberFormat: DATE_FORMAT } }] },
          ],
          fields: "userEnteredFormat.numberFormat",
        },
      })),
  ];
}

export function updateRowCellsRequests(
  sheetId: number,
  rowIndex0: number,
  changes: Array<{ col: number; value: Cell; date?: boolean }>,
): object[] {
  return changes.map((c) => {
    // Clearing a date cell keeps its number format.
    const date = c.date === true && c.value !== null && c.value !== "";
    return {
      updateCells: {
        start: { sheetId, rowIndex: rowIndex0, columnIndex: c.col },
        rows: [{ values: [cellData(c.value, date)] }],
        fields: date
          ? "userEnteredValue,userEnteredFormat.numberFormat"
          : "userEnteredValue",
      },
    };
  });
}

/** One updateCells writing a block of plain values (no date formats) from (rowIndex0, columnIndex0). */
export function writeRowsRequest(
  sheetId: number,
  rowIndex0: number,
  columnIndex0: number,
  rows: Cell[][],
): object {
  return {
    updateCells: {
      start: { sheetId, rowIndex: rowIndex0, columnIndex: columnIndex0 },
      rows: rows.map((r) => ({ values: r.map((c) => cellData(c, false)) })),
      fields: "userEnteredValue",
    },
  };
}

/** Plain values in new rows after the last row that has data; Google finds it, and grows the tab, when it carries the request out (any-status HLD §3.2). */
export function appendRowsRequest(sheetId: number, rows: Cell[][]): object {
  return {
    appendCells: {
      sheetId,
      rows: rows.map((r) => ({ values: r.map((c) => cellData(c, false)) })),
      fields: "userEnteredValue",
    },
  };
}

/** Plain-text format on the first `width` columns from row 2 down, so a value typed there by hand keeps its leading `+` or `0` (my-details HLD §5.2). */
export function textColumnsRequest(sheetId: number, width: number): object {
  return {
    repeatCell: {
      range: {
        sheetId,
        startRowIndex: FIRST_DATA_ROW - 1,
        startColumnIndex: 0,
        endColumnIndex: width,
      },
      cell: { userEnteredFormat: { numberFormat: { type: "TEXT" } } },
      fields: "userEnteredFormat.numberFormat",
    },
  };
}

export function toRgb(hex: string): {
  red: number;
  green: number;
  blue: number;
} {
  const n = parseInt(hex.replace("#", ""), 16);
  return {
    red: ((n >> 16) & 255) / 255,
    green: ((n >> 8) & 255) / 255,
    blue: (n & 255) / 255,
  };
}

export function headerFormat(): Json {
  return {
    textFormat: { bold: true },
    backgroundColor: toRgb(HEADER_FILL),
    borders: { bottom: { style: "SOLID" } },
  };
}

/** Categories rows for spreadsheets.create: names and meanings, seed colours as fills. */
function categoryRows(): Json[] {
  return categoriesNamesTable().map((r, i) => {
    const hex = i > 0 ? (SEED_CATEGORIES[i - 1]?.color ?? null) : null;
    return {
      values: r.map((c, col) => {
        const data = cellData(c, false);
        return col === 1 && hex !== null
          ? { ...data, userEnteredFormat: { backgroundColor: toRgb(hex) } }
          : data;
      }),
    };
  });
}

const rowsOf = (table: Cell[][]): Json[] =>
  table.map((r) => ({ values: r.map((c) => cellData(c, false)) }));

/** Row 1 gets the header style; the other rows are left as given. */
const withHeaderStyle = (rows: Json[]): Json[] =>
  rows.map((row, i) =>
    i > 0
      ? row
      : {
          values: (row.values as Json[]).map((v) => ({
            ...v,
            userEnteredFormat: headerFormat(),
          })),
        },
  );

export function createSpreadsheetBody(
  title: string,
  labels: readonly LabelDef[],
  settings: string[][],
): object {
  return {
    properties: { title },
    sheets: [
      {
        properties: {
          sheetId: 0,
          title: "Tracker",
          gridProperties: FROZEN,
        },
        basicFilter: {
          range: {
            sheetId: 0,
            startRowIndex: 0,
            startColumnIndex: 0,
            endColumnIndex: STANDARD_COLUMNS.length,
          },
        },
        data: [
          {
            startRow: 0,
            startColumn: 0,
            rowData: withHeaderStyle(rowsOf([[...STANDARD_COLUMNS]])),
          },
        ],
      },
      {
        properties: { title: STATUSES_TITLE, gridProperties: FROZEN },
        data: [
          {
            startRow: 0,
            startColumn: 0,
            rowData: withHeaderStyle(rowsOf(statusesTable(labels))),
          },
        ],
      },
      {
        properties: { title: CATEGORIES_TITLE, gridProperties: FROZEN },
        data: [
          {
            startRow: 0,
            startColumn: 0,
            rowData: withHeaderStyle(categoryRows()),
          },
        ],
      },
      {
        properties: { title: "Settings", gridProperties: FROZEN },
        data: [
          {
            startRow: 0,
            startColumn: 0,
            rowData: withHeaderStyle(rowsOf(settings)),
          },
        ],
      },
      {
        properties: { title: DETAILS_TITLE, gridProperties: FROZEN },
        data: [
          {
            startRow: 0,
            startColumn: 0,
            rowData: withHeaderStyle(rowsOf(seedDetailsTable())),
          },
        ],
      },
    ],
  };
}

export { localDateToSerial };
