import type { Cell } from "@/tracker/parse";
import type { FakeSheet, FakeSpreadsheet, Json } from "./model";
import {
  ApiError,
  cellFromData,
  headerCellOf,
  letters,
  newSheet,
  parseRange,
  rgbToHex,
  setFill,
  stripFalse,
  unsupported,
} from "./model";

// Kept independent of the production code on purpose: a hand-picked sample of
// comma-decimal locales, whose formulas Google parses with `;` between arguments.
const SEMICOLON_LOCALES = new Set([
  "uk_UA",
  "de_DE",
  "fr_FR",
  "pl_PL",
  "ru_RU",
  "es_ES",
  "it_IT",
  "pt_BR",
]);

function separatorsOutsideStrings(formula: string): Set<string> {
  const out = new Set<string>();
  let inString = false;
  for (const ch of formula) {
    if (ch === '"') inString = !inString;
    else if (!inString && (ch === "," || ch === ";")) out.add(ch);
  }
  return out;
}

function checkFormulaLocale(ss: FakeSpreadsheet, formula: string): void {
  const wrong = SEMICOLON_LOCALES.has(ss.locale) ? "," : ";";
  if (separatorsOutsideStrings(formula).has(wrong))
    throw new ApiError(
      400,
      `Invalid ConditionValue.userEnteredValue: ${formula} for ConditionType: CUSTOM_FORMULA`,
    );
}

function sheetById(ss: FakeSpreadsheet, sheetId: unknown): FakeSheet {
  const s = ss.sheets.find((x) => x.sheetId === sheetId);
  if (!s) throw new ApiError(400, `No grid with id: ${String(sheetId)}`);
  return s;
}

function setCell(sheet: FakeSheet, r: number, c: number, v: Cell): void {
  while (sheet.values.length <= r) sheet.values.push([]);
  while (sheet.formats.length <= r) sheet.formats.push([]);
  const row = sheet.values[r] as Cell[];
  while (row.length <= c) row.push(null);
  row[c] = v;
}

const UPDATE_FIELDS = new Set([
  "userEnteredValue",
  "userEnteredFormat.numberFormat",
  "userEnteredFormat.backgroundColor",
  "userEnteredFormat",
  "note",
  "dataValidation",
]);

/** Moves the "row:col" entries at and below row `from` by `by` rows; a negative `by` drops the rows removed. */
function shiftCells(sheet: FakeSheet, from: number, by: number): void {
  const shift = <T>(map: Record<string, T>): Record<string, T> => {
    const out: Record<string, T> = {};
    for (const [key, value] of Object.entries(map)) {
      const [r, c] = key.split(":").map(Number) as [number, number];
      if (r < from) out[key] = value;
      else if (r >= from - by) out[`${r + by}:${c}`] = value;
    }
    return out;
  };
  sheet.formulas = shift(sheet.formulas);
  sheet.shown = shift(sheet.shown);
  sheet.notes = shift(sheet.notes);
  sheet.cellValidation = shift(sheet.cellValidation);
}

/** A written value replaces the formula and the shown text; a formula keeps a stand-in for its computed value. */
function setEntered(sheet: FakeSheet, r: number, c: number, v: Json): void {
  const key = `${r}:${c}`;
  Reflect.deleteProperty(sheet.formulas, key);
  Reflect.deleteProperty(sheet.shown, key);
  const formula = (v.userEnteredValue as Json | undefined)?.formulaValue;
  if (formula !== undefined) sheet.formulas[key] = String(formula);
  setCell(sheet, r, c, formula === undefined ? cellFromData(v) : "(computed)");
}

function setOrDelete<T>(
  map: Record<string, T>,
  key: string,
  value: T | undefined,
): void {
  if (value === undefined) Reflect.deleteProperty(map, key);
  else map[key] = value;
}

export function applyRequest(ss: FakeSpreadsheet, req: Json): Json {
  const kinds = Object.keys(req);
  if (kinds.length !== 1) return unsupported(`request ${kinds.join("+")}`);
  const kind = kinds[0] as string;
  const r = req[kind] as Json;
  switch (kind) {
    case "insertDimension": {
      const range = r.range as Json;
      if (range.dimension !== "ROWS")
        return unsupported(`insertDimension ${String(range.dimension)}`);
      const sheet = sheetById(ss, range.sheetId);
      const start = range.startIndex as number;
      const n = (range.endIndex as number) - start;
      if (start > sheet.rowCount || n <= 0)
        throw new ApiError(400, "insertDimension out of range");
      if (start <= sheet.values.length) {
        // New rows inherit formats from the row after (or before, with inheritFromBefore).
        const from = r.inheritFromBefore === true ? start - 1 : start;
        const inherited = sheet.formats[from] ?? [];
        sheet.values.splice(start, 0, ...Array.from({ length: n }, () => []));
        sheet.formats.splice(
          start,
          0,
          ...Array.from({ length: n }, () => structuredClone(inherited)),
        );
      }
      shiftCells(sheet, start, n);
      sheet.rowCount += n;
      return {};
    }
    case "deleteDimension": {
      const range = r.range as Json;
      if (range.dimension !== "ROWS")
        return unsupported(`deleteDimension ${String(range.dimension)}`);
      const sheet = sheetById(ss, range.sheetId);
      const start = range.startIndex as number;
      const end = range.endIndex as number;
      const n = end - start;
      if (start < 0 || n <= 0 || end > sheet.rowCount)
        throw new ApiError(400, "deleteDimension out of range");
      if (sheet.rowCount - n <= sheet.frozenRows)
        throw new ApiError(
          400,
          "You can't delete all the non-frozen rows in a sheet.",
        );
      for (const grid of [sheet.values, sheet.formats, sheet.fills] as Array<
        unknown[]
      >)
        grid.splice(start, n);
      shiftCells(sheet, start, -n);
      sheet.rowCount -= n;
      return {};
    }
    case "moveDimension": {
      const src = r.source as Json;
      if (src.dimension !== "ROWS")
        return unsupported(`moveDimension ${String(src.dimension)}`);
      const sheet = sheetById(ss, src.sheetId);
      const start = src.startIndex as number;
      const end = src.endIndex as number;
      const dest = r.destinationIndex as number;
      if (
        start < 0 ||
        end <= start ||
        end > sheet.rowCount ||
        dest < 0 ||
        dest > sheet.rowCount ||
        (dest > start && dest < end)
      )
        throw new ApiError(400, "moveDimension out of range");
      // Values, number formats and fills travel with their rows.
      for (const grid of [sheet.values, sheet.formats, sheet.fills] as Array<
        unknown[]
      >) {
        while (grid.length < Math.max(end, dest)) grid.push([]);
        const moved = grid.splice(start, end - start);
        grid.splice(dest > start ? dest - moved.length : dest, 0, ...moved);
      }
      return {};
    }
    case "appendDimension": {
      const sheet = sheetById(ss, r.sheetId);
      const length = r.length as number;
      if (r.dimension === "ROWS") sheet.rowCount += length;
      else if (r.dimension === "COLUMNS") sheet.columnCount += length;
      else return unsupported(`appendDimension ${String(r.dimension)}`);
      return {};
    }
    case "updateCells": {
      const start = r.start as Json;
      const sheet = sheetById(ss, start.sheetId);
      const fields = String(r.fields).split(",");
      if (!fields.every((f) => UPDATE_FIELDS.has(f)))
        return unsupported(`updateCells fields ${String(r.fields)}`);
      const withValue = fields.includes("userEnteredValue");
      const whole = fields.includes("userEnteredFormat");
      const withFormat =
        whole || fields.includes("userEnteredFormat.numberFormat");
      const withFill =
        whole || fields.includes("userEnteredFormat.backgroundColor");
      const rows = r.rows as Array<{ values?: Json[] }>;
      rows.forEach((row, dr) => {
        (row.values ?? []).forEach((v, dc) => {
          const ri = (start.rowIndex as number) + dr;
          const ci = (start.columnIndex as number) + dc;
          if (ri >= sheet.rowCount || ci >= sheet.columnCount)
            throw new ApiError(
              400,
              `Range (${sheet.title}!${letters(ci)}${ri + 1}) exceeds grid limits.`,
            );
          if (withValue) setEntered(sheet, ri, ci, v);
          const key = `${ri}:${ci}`;
          if (fields.includes("note"))
            setOrDelete(sheet.notes, key, v.note as string | undefined);
          if (fields.includes("dataValidation"))
            setOrDelete(
              sheet.cellValidation,
              key,
              v.dataValidation as object | undefined,
            );
          if (withFill)
            setFill(
              sheet,
              ri,
              ci,
              rgbToHex(
                (v.userEnteredFormat as Json | undefined)?.backgroundColor as
                  Json | undefined,
              ),
            );
          if (withFormat) {
            setCell(sheet, ri, ci, sheet.values[ri]?.[ci] ?? null);
            const fmtRow = sheet.formats[ri] as Array<object | undefined>;
            fmtRow[ci] = (v.userEnteredFormat as Json | undefined)
              ?.numberFormat as object | undefined;
          }
        });
      });
      return {};
    }
    case "addSheet": {
      const props = r.properties as Json;
      const title = String(props.title);
      if (ss.sheets.some((s) => s.title.toLowerCase() === title.toLowerCase()))
        throw new ApiError(
          400,
          `A sheet with the name "${title}" already exists.`,
        );
      const sheetId =
        (props.sheetId as number | undefined) ??
        Math.max(0, ...ss.sheets.map((s) => s.sheetId)) + 1;
      if (ss.sheets.some((s) => s.sheetId === sheetId))
        throw new ApiError(400, `Sheet id ${sheetId} is already in use.`);
      const sheet = newSheet(sheetId, title, []);
      ss.sheets.push(sheet);
      return {
        addSheet: {
          properties: {
            sheetId,
            title,
            index: ss.sheets.length - 1,
            gridProperties: {
              rowCount: sheet.rowCount,
              columnCount: sheet.columnCount,
            },
          },
        },
      };
    }
    case "repeatCell": {
      const range = r.range as Json;
      const sheet = sheetById(ss, range.sheetId);
      if (
        range.startRowIndex !== 0 ||
        range.endRowIndex !== 1 ||
        range.startColumnIndex !== 0 ||
        String(r.fields) !==
          "userEnteredFormat.textFormat.bold,userEnteredFormat.backgroundColor,userEnteredFormat.borders.bottom"
      )
        return unsupported(`repeatCell ${JSON.stringify(r)}`);
      const fmt = (r.cell as Json).userEnteredFormat as Json;
      for (let c = 0; c < (range.endColumnIndex as number); c++)
        sheet.header[c] = headerCellOf(fmt);
      return {};
    }
    case "updateSheetProperties": {
      const props = r.properties as Json;
      const sheet = sheetById(ss, props.sheetId);
      if (String(r.fields) !== "gridProperties.frozenRowCount")
        return unsupported(`updateSheetProperties ${String(r.fields)}`);
      sheet.frozenRows = (props.gridProperties as Json)
        .frozenRowCount as number;
      return {};
    }
    case "addConditionalFormatRule": {
      const rule = r.rule as Json;
      const ranges = rule.ranges as Json[];
      const sheet = sheetById(ss, ranges[0]?.sheetId);
      const index = (r.index as number | undefined) ?? 0;
      const cond = (rule.booleanRule as Json | undefined)?.condition as
        | { type?: string; values?: Array<{ userEnteredValue?: string }> }
        | undefined;
      if (cond?.type === "CUSTOM_FORMULA")
        checkFormulaLocale(ss, cond.values?.[0]?.userEnteredValue ?? "");
      if (index > sheet.conditionalFormats.length)
        throw new ApiError(400, "addConditionalFormatRule index out of range");
      sheet.conditionalFormats.splice(index, 0, structuredClone(rule));
      return {};
    }
    case "deleteConditionalFormatRule": {
      const sheet = sheetById(ss, r.sheetId);
      const index = r.index as number;
      if (index < 0 || index >= sheet.conditionalFormats.length)
        throw new ApiError(
          400,
          "deleteConditionalFormatRule index out of range",
        );
      const [rule] = sheet.conditionalFormats.splice(index, 1);
      return { deleteConditionalFormatRule: { rule } };
    }
    case "setDataValidation": {
      const range = r.range as Json;
      const sheet = sheetById(ss, range.sheetId);
      const col = range.startColumnIndex as number;
      if (
        range.startRowIndex !== 1 ||
        range.endRowIndex !== undefined ||
        range.endColumnIndex !== col + 1
      )
        return unsupported(`setDataValidation range ${JSON.stringify(range)}`);
      const cond = (r.rule as Json | undefined)?.condition as Json | undefined;
      if (cond?.type === "ONE_OF_RANGE") {
        const ref = String(
          (cond.values as Json[] | undefined)?.[0]?.userEnteredValue ?? "",
        ).replace(/^=/, "");
        const { title } = parseRange(ref);
        if (!ss.sheets.some((x) => x.title === title))
          throw new ApiError(400, `Invalid data validation range: ${ref}`);
      }
      if (r.rule === undefined) Reflect.deleteProperty(sheet.validation, col);
      else sheet.validation[col] = stripFalse(r.rule) as object;
      return {};
    }
    default:
      return unsupported(`request ${kind}`);
  }
}
