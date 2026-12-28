import {
  CATEGORIES_TITLE,
  categoriesNamesTable,
  SEED_CATEGORIES,
} from "@/tracker/categories";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import {
  DETAIL_VALUE_COLUMN,
  DETAILS_TITLE,
  seedDetailsTable,
} from "@/tracker/details";
import { localDateToSerial } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import { statusesTable } from "@/tracker/tabs";
import type { LabelDef } from "@/tracker/types";
import { STATUSES_TITLE } from "./mapping";

const DATE_FORMAT = { type: "DATE", pattern: "yyyy-mm-dd" } as const;
/** Plain text: what is typed into the cell later stays as typed (a leading "+" or "0", "=…"). */
const TEXT_FORMAT = { type: "TEXT" } as const;
/** First data row (1-based) of every tab; row 1 is the header. */
export const FIRST_DATA_ROW = 2;
/** Column (0-based) of the Statuses tab that holds the Category dropdown: B. */
export const CATEGORY_COLUMN = 1;
const HEADER_FILL = "#F1F3F4";
const FROZEN = { frozenRowCount: 1 };

type Json = Record<string, unknown>;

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

const textCell = (value: string): Json => ({
  ...cellData(value, false),
  userEnteredFormat: { numberFormat: TEXT_FORMAT },
});

/** One cell written as text and formatted as plain text, so a later hand edit is not turned into a number, a date or a formula (my-details HLD §3). */
export function writeTextCellRequest(
  sheetId: number,
  rowIndex0: number,
  columnIndex0: number,
  value: string,
): object {
  return {
    updateCells: {
      start: { sheetId, rowIndex: rowIndex0, columnIndex: columnIndex0 },
      rows: [{ values: [textCell(value)] }],
      fields: "userEnteredValue,userEnteredFormat.numberFormat",
    },
  };
}

/** My details rows for spreadsheets.create: the predefined names, each value cell formatted as plain text. */
function detailRows(): Json[] {
  return seedDetailsTable().map((r, i) => ({
    values: r.map((c, col) =>
      i > 0 && col === DETAIL_VALUE_COLUMN ? textCell(c) : cellData(c, false),
    ),
  }));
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
            rowData: withHeaderStyle(detailRows()),
          },
        ],
      },
    ],
  };
}

export { localDateToSerial };
