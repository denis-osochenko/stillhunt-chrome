/** The stored spreadsheet of the stand-in: cells, grid, A1 ranges and value reads. */
export type CellInput = string | number | boolean;

export interface ExtendedValue {
  stringValue?: string;
  numberValue?: number;
  boolValue?: boolean;
  formulaValue?: string;
}

/** The stored part of the API's CellData. */
export interface CellData {
  userEnteredValue?: ExtendedValue;
  userEnteredFormat?: Record<string, unknown>;
  note?: string;
  dataValidation?: unknown;
}

export interface Sheet {
  sheetId: number;
  title: string;
  rowCount: number;
  columnCount: number;
  frozenRowCount: number;
  /** Sparse rows of sparse cells; never longer than the grid. */
  cells: CellData[][];
}

export interface Spreadsheet {
  id: string;
  title: string;
  sheets: Sheet[];
}

export type Json = Record<string, unknown>;
export type Dimension = "ROWS" | "COLUMNS";

export interface GridRange {
  sheetId?: number;
  startRowIndex?: number;
  endRowIndex?: number;
  startColumnIndex?: number;
  endColumnIndex?: number;
}

export interface DimensionRange {
  sheetId?: number;
  dimension: Dimension;
  startIndex: number;
  endIndex: number;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** Request kinds that only change how the sheet looks; no test reads their effect. */
export const IGNORED = new Set([
  "addConditionalFormatRule",
  "updateConditionalFormatRule",
  "deleteConditionalFormatRule",
  "updateBorders",
  "updateDimensionProperties",
  "autoResizeDimensions",
  "setBasicFilter",
]);

export const inputCell = (v: CellInput): CellData =>
  v === ""
    ? {}
    : {
        userEnteredValue:
          typeof v === "number"
            ? { numberValue: v }
            : typeof v === "boolean"
              ? { boolValue: v }
              : { stringValue: v },
      };

export const newSheet = (
  sheetId: number,
  title: string,
  grid: Partial<
    Pick<Sheet, "rowCount" | "columnCount" | "frozenRowCount">
  > = {},
): Sheet => ({
  sheetId,
  title,
  rowCount: grid.rowCount ?? 1000,
  columnCount: grid.columnCount ?? 26,
  frozenRowCount: grid.frozenRowCount ?? 0,
  cells: [],
});

export function setCell(
  sheet: Sheet,
  r: number,
  c: number,
  cell: CellData,
): void {
  if (r >= sheet.rowCount || c >= sheet.columnCount)
    throw new ApiError(
      `Range exceeds grid limits: row ${r + 1}, column ${c + 1}`,
    );
  (sheet.cells[r] ??= [])[c] = cell;
}

/** What a cell shows (FORMATTED_VALUE) or holds (the other renders). Formulas are not evaluated. */
export function render(cell: CellData | undefined, mode: string): CellInput {
  const v = cell?.userEnteredValue;
  if (!v) return "";
  if (v.formulaValue !== undefined)
    return mode === "FORMULA" ? v.formulaValue : "#ERROR!";
  if (v.stringValue !== undefined) return v.stringValue;
  const raw = v.numberValue ?? v.boolValue ?? "";
  if (mode !== "FORMATTED_VALUE") return raw;
  if (typeof raw === "boolean") return raw ? "TRUE" : "FALSE";
  const format = cell.userEnteredFormat?.["numberFormat"] as
    { type?: string } | undefined;
  return format?.type === "DATE"
    ? new Date(Date.UTC(1899, 11, 30) + Number(raw) * 86_400_000)
        .toISOString()
        .slice(0, 10)
    : String(raw);
}

/** Values as the API returns them: no trailing empty cells in a row, no trailing empty rows. */
export function trimmed(rows: CellInput[][]): CellInput[][] {
  const out = rows.map((row) => {
    let end = row.length;
    while (end > 0 && row[end - 1] === "") end--;
    return row.slice(0, end);
  });
  while (out.length > 0 && out.at(-1)?.length === 0) out.pop();
  return out;
}

export interface Area {
  sheet: Sheet;
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

export const columnIndex = (letters: string): number =>
  [...letters].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;

/** An A1 range: `Tab`, `'Tab'`, `'Tab'!A2`, `'Tab'!B2:B`, `'Tab'!A1:C9`. */
export function areaOf(book: Spreadsheet, a1: string): Area {
  const m = /^(?:'((?:[^']|'')+)'|([^!']+))(?:!(.+))?$/.exec(a1);
  const title = m?.[1]?.replace(/''/g, "'") ?? m?.[2];
  const sheet = book.sheets.find(
    (s) => s.title.toLowerCase() === title?.toLowerCase(),
  );
  if (!m || !sheet) throw new ApiError(`Unable to parse range: ${a1}`);
  const whole = {
    sheet,
    r0: 0,
    r1: sheet.rowCount,
    c0: 0,
    c1: sheet.columnCount,
  };
  if (m[3] === undefined) return whole;
  const cells = /^([A-Z]*)(\d*)(?::([A-Z]*)(\d*))?$/.exec(m[3]);
  if (!cells) throw new ApiError(`Unable to parse range: ${a1}`);
  const [, fromCol, fromRow, toCol, toRow] = cells;
  const single = toCol === undefined;
  return {
    sheet,
    r0: fromRow ? Number(fromRow) - 1 : 0,
    r1: single && fromRow ? Number(fromRow) : Number(toRow) || sheet.rowCount,
    c0: fromCol ? columnIndex(fromCol) : 0,
    c1:
      single && fromCol
        ? columnIndex(fromCol) + 1
        : toCol
          ? columnIndex(toCol) + 1
          : sheet.columnCount,
  };
}

export const grid = <T>(
  a: Area,
  of: (cell: CellData | undefined) => T,
): T[][] =>
  Array.from({ length: Math.max(0, a.r1 - a.r0) }, (_, r) =>
    Array.from({ length: Math.max(0, a.c1 - a.c0) }, (_, c) =>
      of(a.sheet.cells[a.r0 + r]?.[a.c0 + c]),
    ),
  );

export function valueRange(book: Spreadsheet, a1: string, mode: string): Json {
  const area = areaOf(book, a1);
  const values = trimmed(grid(area, (cell) => render(cell, mode)));
  const title = /^\w+$/.test(area.sheet.title)
    ? area.sheet.title
    : `'${area.sheet.title.replace(/'/g, "''")}'`;
  return {
    range: `${title}!A1:Z${area.sheet.rowCount}`,
    majorDimension: "ROWS",
    ...(values.length > 0 ? { values } : {}),
  };
}
