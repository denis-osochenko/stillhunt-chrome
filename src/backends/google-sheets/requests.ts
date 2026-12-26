import {
  CATEGORIES_TITLE,
  categoriesNamesTable,
  SEED_CATEGORIES,
} from "@/tracker/categories";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { localDateToSerial } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import { DETAILS_TITLE, detailsTable } from "@/tracker/details";
import { statusesTable } from "@/tracker/tabs";
import type { LabelDef } from "@/tracker/types";
import { STATUSES_TITLE } from "./mapping";

const DATE_FORMAT = { type: "DATE", pattern: "yyyy-mm-dd" } as const;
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

/** Plain text whatever it looks like: a leading + or 0 stays, "=" starts no formula, and the cell keeps text typed into it by hand. */
function textData(value: string): Json {
  return {
    ...cellData(value, false),
    userEnteredFormat: { numberFormat: { type: "TEXT" } },
  };
}

export function textCellRequest(
  sheetId: number,
  rowIndex: number,
  columnIndex: number,
  value: string,
): object {
  return {
    updateCells: {
      start: { sheetId, rowIndex, columnIndex },
      rows: [{ values: [textData(value)] }],
      fields: "userEnteredValue,userEnteredFormat.numberFormat",
    },
  };
}

const rowsRange = (sheetId: number, start: number): Json => ({
  sheetId,
  dimension: "ROWS",
  startIndex: start,
  endIndex: start + 1,
});

/**
 * A new row at `rowIndex` holding `texts`, or `cells` as they were entered
 * (Undo). Past the end of the grid the grid grows instead of shifting rows.
 */
export function insertDetailRequests(
  sheetId: number,
  rowIndex: number,
  rowCount: number,
  texts: string[],
  cells?: object[],
): object[] {
  const room =
    rowIndex < rowCount
      ? {
          insertDimension: {
            range: rowsRange(sheetId, rowIndex),
            inheritFromBefore: rowIndex > 1, // never the header's style
          },
        }
      : {
          appendDimension: {
            sheetId,
            dimension: "ROWS",
            length: rowIndex - rowCount + 1,
          },
        };
  if (cells === undefined || cells.length === 0)
    return [
      room,
      ...texts.map((t, col) => textCellRequest(sheetId, rowIndex, col, t)),
    ];
  const width = Math.max(cells.length, texts.length);
  const values = Array.from({ length: width }, (_, col) => {
    const cell = (cells[col] ?? {}) as Json;
    const value = texts[col];
    return cell.userEnteredValue === undefined && value
      ? { ...cell, ...textData(value) }
      : cell;
  });
  return [
    room,
    {
      updateCells: {
        start: { sheetId, rowIndex, columnIndex: 0 },
        rows: [{ values }],
        fields: "userEnteredValue,userEnteredFormat,note,dataValidation",
      },
    },
  ];
}

/** Removes one row. The grid keeps a row below the frozen header, which the API insists on. */
export function deleteRowRequests(
  sheetId: number,
  rowIndex: number,
  rowCount: number,
): object[] {
  return [
    ...(rowIndex + 1 >= rowCount
      ? [{ appendDimension: { sheetId, dimension: "ROWS", length: 1 } }]
      : []),
    { deleteDimension: { range: rowsRange(sheetId, rowIndex) } },
  ];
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

/** A new tracker's My details tab: the values are text cells. */
const detailsRows = (): Json[] =>
  detailsTable().map(([name, value], i) => ({
    values: [
      cellData(name ?? "", false),
      i === 0 ? cellData(value ?? "", false) : textData(value ?? ""),
    ],
  }));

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
            rowData: withHeaderStyle(detailsRows()),
          },
        ],
      },
    ],
  };
}

export { localDateToSerial };
