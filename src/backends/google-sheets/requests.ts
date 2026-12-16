import {
  CATEGORIES_TITLE,
  categoriesNamesTable,
  SEED_CATEGORIES,
} from "../../tracker/categories";
import type { RuleSpec } from "../../tracker/colors";
import { STANDARD_COLUMNS } from "../../tracker/columns";
import { localDateToSerial } from "../../tracker/dates";
import {
  type ArgSeparator,
  columnLetter,
  isOurFormula,
  localizeFormula,
  ruleFormula,
} from "../../tracker/formulas";
import type { Cell } from "../../tracker/parse";
import { statusesTable } from "../../tracker/tabs";
import type { CategoryDef, LabelDef } from "../../tracker/types";
import { STATUSES_TITLE } from "./mapping";

const DATE_FORMAT = { type: "DATE", pattern: "yyyy-mm-dd" } as const;
/** First data row (1-based) of every tab; row 1 is the header. */
export const FIRST_DATA_ROW = 2;
/** Column (0-based) of the Statuses tab that holds the Category dropdown: B. */
export const CATEGORY_COLUMN = 1;
/** Source of our dropdowns: column A of `title`, from `row` down. */
export function dropdownSource(title: string, row = FIRST_DATA_ROW): string {
  return `=${title}!$A$${row}:$A`;
}
export const STATUS_VALIDATION_RANGE = dropdownSource(STATUSES_TITLE);
export const CATEGORY_VALIDATION_RANGE = dropdownSource(CATEGORIES_TITLE);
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

function toRgb(hex: string): { red: number; green: number; blue: number } {
  const n = parseInt(hex.replace("#", ""), 16);
  return {
    red: ((n >> 16) & 255) / 255,
    green: ((n >> 8) & 255) / 255,
    blue: (n & 255) / 255,
  };
}

export function conditionalFormatRequests(
  sheetId: number,
  statusCol: number,
  width: number,
  specs: RuleSpec[],
  existing: Array<{ index: number; formula: string }>,
  separator: ArgSeparator = ",",
): object[] {
  const col = columnLetter(statusCol);
  const deletes = existing
    .filter((e) => isOurFormula(e.formula))
    .map((e) => e.index)
    .sort((a, b) => b - a)
    .map((index) => ({ deleteConditionalFormatRule: { sheetId, index } }));
  const adds = specs.map((spec, index) => ({
    addConditionalFormatRule: {
      index,
      rule: {
        // The rules stop at the last header column.
        ranges: [
          {
            sheetId,
            startRowIndex: 0,
            startColumnIndex: 0,
            endColumnIndex: width,
          },
        ],
        booleanRule: {
          condition: {
            type: "CUSTOM_FORMULA",
            values: [
              {
                userEnteredValue: localizeFormula(
                  "=" + ruleFormula(spec, col),
                  separator,
                ),
              },
            ],
          },
          format: { backgroundColor: toRgb(spec.color) },
        },
      },
    },
  }));
  return [...deletes, ...adds];
}

export function statusValidationRequest(
  sheetId: number,
  statusCol: number,
  on: boolean,
): object {
  const range = {
    sheetId,
    startRowIndex: 1,
    startColumnIndex: statusCol,
    endColumnIndex: statusCol + 1,
  };
  if (!on) return { setDataValidation: { range } };
  return {
    setDataValidation: {
      range,
      rule: {
        condition: {
          type: "ONE_OF_RANGE",
          values: [{ userEnteredValue: STATUS_VALIDATION_RANGE }],
        },
        strict: false,
        showCustomUi: true,
      },
    },
  };
}

/** The Category dropdown on Statuses column B (from row 2); the Categories tab must exist. */
export function categoryValidationRequest(sheetId: number): object {
  return {
    setDataValidation: {
      range: {
        sheetId,
        startRowIndex: FIRST_DATA_ROW - 1,
        startColumnIndex: CATEGORY_COLUMN,
        endColumnIndex: CATEGORY_COLUMN + 1,
      },
      rule: {
        condition: {
          type: "ONE_OF_RANGE",
          values: [{ userEnteredValue: CATEGORY_VALIDATION_RANGE }],
        },
        strict: false,
        showCustomUi: true,
      },
    },
  };
}

function headerFormat(): Json {
  return {
    textFormat: { bold: true },
    backgroundColor: toRgb(HEADER_FILL),
    borders: { bottom: { style: "SOLID" } },
  };
}

/** Bold grey row 1 with a solid bottom border over `width` columns, frozen. */
export function headerStyleRequests(sheetId: number, width: number): object[] {
  return [
    {
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: width,
        },
        cell: { userEnteredFormat: headerFormat() },
        fields:
          "userEnteredFormat.textFormat.bold,userEnteredFormat.backgroundColor,userEnteredFormat.borders.bottom",
      },
    },
    {
      updateSheetProperties: {
        properties: { sheetId, gridProperties: { frozenRowCount: 1 } },
        fields: "gridProperties.frozenRowCount",
      },
    },
  ];
}

/**
 * First row of the source range of our dropdown on `sourceTitle`
 * (`dropdownSource(sourceTitle, n)`), or null when the rule is not ours. Sheets
 * shifts `n` when rows of the source tab are moved or inserted above it, so
 * any `n` still counts as ours.
 * The API omits false booleans, so a missing `strict` counts as false.
 */
export function ourValidationRow(
  rule: object,
  sourceTitle: string,
): number | null {
  const r = rule as {
    condition?: {
      type?: string;
      values?: Array<{ userEnteredValue?: string }>;
    };
    strict?: boolean;
    showCustomUi?: boolean;
  };
  const extraKeys = Object.keys(rule).some(
    (k) => !["condition", "strict", "showCustomUi"].includes(k),
  );
  if (
    extraKeys ||
    r.condition?.type !== "ONE_OF_RANGE" ||
    r.condition.values?.length !== 1 ||
    (r.strict ?? false) !== false ||
    r.showCustomUi !== true
  )
    return null;
  const m = /^=(.+)!\$A\$(\d+):\$A$/.exec(
    r.condition.values[0]?.userEnteredValue ?? "",
  );
  return m !== null && m[1] === sourceTitle ? Number(m[2]) : null;
}

/** Our Status dropdown (D2), at any start row. */
export function isOurValidation(rule: object): boolean {
  return ourValidationRow(rule, STATUSES_TITLE) !== null;
}

/** Our dropdown on `sourceTitle` whose range no longer starts at the first data row: it skips or adds rows. */
export function isDriftedValidation(
  rule: object | null,
  sourceTitle: string,
): boolean {
  if (rule === null) return false;
  const row = ourValidationRow(rule, sourceTitle);
  return row !== null && row !== FIRST_DATA_ROW;
}

/**
 * One updateCells painting column B of a new Categories tab (from row 2) with
 * the given categories' colours, in table order; null leaves the cell without
 * a fill. Never writes text.
 */
export function categoryFillRequests(
  sheetId: number,
  categories: readonly CategoryDef[],
): object[] {
  if (categories.length === 0) return [];
  const rows = categories.map(({ color: hex }) => ({
    values: [
      hex === null
        ? {}
        : { userEnteredFormat: { backgroundColor: toRgb(hex) } },
    ],
  }));
  return [
    {
      updateCells: {
        start: { sheetId, rowIndex: 1, columnIndex: 1 },
        rows,
        fields: "userEnteredFormat.backgroundColor",
      },
    },
  ];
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
    ],
  };
}

export { localDateToSerial };
