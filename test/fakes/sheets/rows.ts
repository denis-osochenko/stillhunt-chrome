/** Whole rows and exact cells of the fake Sheets API: what deleting, inserting and restoring a row needs. */
import type { Cell } from "@/tracker/parse";
import { ApiError, rgbToHex, type FakeSheet, type Json } from "./model";

/** What the fake reports for a formula it did not compute: written by the backend, not seeded by a test. */
export const COMPUTED = "(computed)";

/** CellData fields the fake keeps as they are. */
export const KEPT_FIELDS = ["note", "dataValidation", "textFormatRuns"];

const shiftKeys = <T>(
  cells: Record<string, T>,
  move: (row: number) => number | null,
): Record<string, T> =>
  Object.fromEntries(
    Object.entries(cells).flatMap(([key, v]) => {
      const [r, c] = key.split(":").map(Number);
      const to = move(r as number);
      return to === null ? [] : [[`${to}:${c}`, v]];
    }),
  );

/** Moves what is kept by "row:col" along with the rows; `move` answers null for a deleted row. */
export function shiftCells(
  sheet: FakeSheet,
  move: (row: number) => number | null,
): void {
  sheet.formulas = shiftKeys(sheet.formulas, move);
  sheet.shown = shiftKeys(sheet.shown, move);
  sheet.kept = shiftKeys(sheet.kept, move);
}

export function deleteRows(sheet: FakeSheet, start: number, end: number): void {
  if (start < 0 || end <= start || end > sheet.rowCount)
    throw new ApiError(400, "deleteDimension out of range");
  // As Google does; frozen rows do not count.
  if (sheet.rowCount - (end - start) <= sheet.frozenRows)
    throw new ApiError(
      400,
      "Invalid requests[0].deleteDimension: You can't delete all the rows on the sheet.",
    );
  for (const grid of [sheet.values, sheet.formats, sheet.fills] as unknown[][])
    grid.splice(start, end - start);
  shiftCells(sheet, (r) =>
    r < start ? r : r < end ? null : r - (end - start),
  );
  sheet.rowCount -= end - start;
}

const enteredValue = (v: Cell | undefined): Json | undefined =>
  v === null || v === undefined || v === ""
    ? undefined
    : typeof v === "number"
      ? { numberValue: v }
      : typeof v === "boolean"
        ? { boolValue: v }
        : { stringValue: v };

/** One cell as `spreadsheets.get` answers `userEnteredValue`, `userEnteredFormat` and the kept fields. */
export function exactCell(sheet: FakeSheet, r: number, c: number): Json {
  const formula = sheet.formulas[`${r}:${c}`];
  const value =
    formula !== undefined
      ? { formulaValue: formula }
      : enteredValue(sheet.values[r]?.[c]);
  const numberFormat = sheet.formats[r]?.[c];
  const fill = sheet.fills[r]?.[c];
  const format = {
    ...(numberFormat ? { numberFormat } : {}),
    ...(fill ? { backgroundColor: hexChannels(fill) } : {}),
  };
  return {
    ...(value ? { userEnteredValue: value } : {}),
    ...(Object.keys(format).length > 0 ? { userEnteredFormat: format } : {}),
    ...structuredClone(sheet.kept[`${r}:${c}`] ?? {}),
  };
}

const hexChannels = (hex: string): Json => ({
  red: parseInt(hex.slice(1, 3), 16) / 255,
  green: parseInt(hex.slice(3, 5), 16) / 255,
  blue: parseInt(hex.slice(5, 7), 16) / 255,
});

/** The whole `userEnteredFormat` of a written cell: number format and fill; absent clears both. */
export function setFormat(
  sheet: FakeSheet,
  r: number,
  c: number,
  format: Json | undefined,
): void {
  for (const grid of [sheet.formats, sheet.fills] as unknown[][][])
    while (grid.length <= r) grid.push([]);
  (sheet.formats[r] as Array<object | undefined>)[c] = format?.numberFormat as
    object | undefined;
  (sheet.fills[r] as Array<string | undefined>)[c] = rgbToHex(
    format?.backgroundColor as Json | undefined,
  );
}
