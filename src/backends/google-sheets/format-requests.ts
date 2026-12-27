import { CATEGORIES_TITLE } from "@/tracker/categories";
import type { RuleSpec } from "@/tracker/colors";
import {
  type ArgSeparator,
  columnLetter,
  isOurFormula,
  localizeFormula,
  ruleFormula,
} from "@/tracker/formulas";
import type { CategoryDef } from "@/tracker/types";
import { STATUSES_TITLE } from "./mapping";
import {
  CATEGORY_COLUMN,
  FIRST_DATA_ROW,
  headerFormat,
  toRgb,
} from "./requests";

/** Source of our dropdowns: column A of `title`, from `row` down. */
export function dropdownSource(title: string, row = FIRST_DATA_ROW): string {
  return `=${title}!$A$${row}:$A`;
}
export const STATUS_VALIDATION_RANGE = dropdownSource(STATUSES_TITLE);
export const CATEGORY_VALIDATION_RANGE = dropdownSource(CATEGORIES_TITLE);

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

/** Plain-text cells below the header in the first `width` columns, so what the user types there is kept as typed (my-details HLD §4). */
export function textCellsRequest(sheetId: number, width: number): object {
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
