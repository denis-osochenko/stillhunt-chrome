import type { Cell } from "@/tracker/parse";
import type { FakeSheet, FakeSpreadsheet, Json } from "./model";
import {
  ApiError,
  cellFromData,
  headerCellOf,
  letters,
  newSheet,
  parseRange,
  reorderRows,
  rgbToHex,
  ROW_FIELDS,
  setFill,
  stripFalse,
  unsupported,
  usedRows,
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

const range0 = (from: number, to: number): number[] =>
  Array.from({ length: Math.max(0, to - from) }, (_, i) => from + i);

/** A cell written with the whole-row mask: a field that is left out clears it. */
function writeCell(sheet: FakeSheet, r: number, c: number, v: Json): void {
  const key = `${r}:${c}`;
  const uev = v.userEnteredValue as Json | undefined;
  const formula = uev?.formulaValue as string | undefined;
  if (formula !== undefined) {
    const result = sheet.results[formula];
    if (result === undefined) unsupported(`the new formula ${formula}`);
    setCell(sheet, r, c, result as Cell);
    sheet.formulas[key] = formula;
  } else {
    setCell(sheet, r, c, cellFromData(v));
    Reflect.deleteProperty(sheet.formulas, key);
  }
  Reflect.deleteProperty(sheet.shown, key);
  const { numberFormat, backgroundColor, ...rest } = (v.userEnteredFormat ??
    {}) as Json;
  if (Object.keys(rest).length > 0)
    unsupported(`cell format ${Object.keys(rest).join()}`);
  (sheet.formats[r] as Array<object | undefined>)[c] = numberFormat as
    object | undefined;
  setFill(sheet, r, c, rgbToHex(backgroundColor as Json | undefined));
  if (v.note === undefined) Reflect.deleteProperty(sheet.notes, key);
  else sheet.notes[key] = String(v.note);
  if (v.textFormatRuns !== undefined) unsupported("textFormatRuns");
  // Validation is kept per column here, so a row can only bring back the column's rule.
  if (JSON.stringify(v.dataValidation) !== JSON.stringify(sheet.validation[c]))
    unsupported("a validation rule of one cell");
}

const UPDATE_FIELDS = new Set([
  "userEnteredValue",
  "userEnteredFormat.numberFormat",
  "userEnteredFormat.backgroundColor",
]);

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
      const before = r.inheritFromBefore === true;
      // The row to inherit from has to exist.
      if (
        n <= 0 ||
        (before ? start < 1 || start > sheet.rowCount : start >= sheet.rowCount)
      )
        throw new ApiError(400, "insertDimension out of range");
      const rows = usedRows(sheet, start);
      const from = before ? start - 1 : start;
      const formats = sheet.formats[from] ?? [];
      const fills = sheet.fills[from] ?? [];
      reorderRows(sheet, [
        ...range0(0, start),
        ...Array.from({ length: n }, () => null),
        ...range0(start, rows),
      ]);
      // New rows take the formats of the row they inherit from.
      for (let i = start; i < start + n; i++) {
        sheet.formats[i] = structuredClone(formats);
        sheet.fills[i] = [...fills];
      }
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
      if (start < 0 || end <= start || end > sheet.rowCount)
        throw new ApiError(400, "deleteDimension out of range");
      const loose = sheet.rowCount - sheet.frozenRows;
      if (end - Math.max(start, sheet.frozenRows) >= loose)
        throw new ApiError(
          400,
          "Sorry, it is not possible to delete all non-frozen rows.",
        );
      reorderRows(sheet, [
        ...range0(0, start),
        ...range0(end, Math.max(end, usedRows(sheet))),
      ]);
      sheet.rowCount -= end - start;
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
      const rows = range0(0, usedRows(sheet, Math.max(end, dest)));
      const moved = rows.splice(start, end - start);
      rows.splice(dest > start ? dest - moved.length : dest, 0, ...moved);
      reorderRows(sheet, rows);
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
    case "appendCells": {
      if (String(r.fields) !== "userEnteredValue")
        return unsupported(`appendCells fields ${String(r.fields)}`);
      const sheet = sheetById(ss, r.sheetId);
      const rows = r.rows as Array<{ values?: Json[] }>;
      // Rows go below the last row that has a value; a row with formats only is no data.
      const hasValue = (c: Cell): boolean =>
        c !== null && c !== undefined && c !== "";
      const at = sheet.values.findLastIndex((row) => row.some(hasValue)) + 1;
      sheet.rowCount = Math.max(sheet.rowCount, at + rows.length);
      rows.forEach((row, dr) => {
        (row.values ?? []).forEach((v, dc) => {
          const ri = at + dr;
          if (dc >= sheet.columnCount)
            throw new ApiError(
              400,
              `Range (${sheet.title}!${letters(dc)}${ri + 1}) exceeds grid limits.`,
            );
          setCell(sheet, ri, dc, cellFromData(v));
          // A written value replaces the formula and what the cell showed.
          Reflect.deleteProperty(sheet.formulas, `${ri}:${dc}`);
          Reflect.deleteProperty(sheet.shown, `${ri}:${dc}`);
        });
      });
      return {};
    }
    case "updateCells": {
      const start = r.start as Json;
      const sheet = sheetById(ss, start.sheetId);
      const fields = String(r.fields).split(",");
      const wholeRow = String(r.fields) === ROW_FIELDS;
      if (!wholeRow && !fields.every((f) => UPDATE_FIELDS.has(f)))
        return unsupported(`updateCells fields ${String(r.fields)}`);
      const withValue = fields.includes("userEnteredValue");
      const withFormat = fields.includes("userEnteredFormat.numberFormat");
      const withFill = fields.includes("userEnteredFormat.backgroundColor");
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
          if (wholeRow) {
            writeCell(sheet, ri, ci, v);
            return;
          }
          if (withValue) {
            setCell(sheet, ri, ci, cellFromData(v));
            // A new value replaces the formula and what the cell showed.
            Reflect.deleteProperty(sheet.formulas, `${ri}:${ci}`);
            Reflect.deleteProperty(sheet.shown, `${ri}:${ci}`);
          }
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
      if (String(r.fields) === "userEnteredFormat.numberFormat") {
        const format = ((r.cell as Json).userEnteredFormat as Json)
          .numberFormat as object;
        const end = (range.endRowIndex as number | undefined) ?? sheet.rowCount;
        for (let row = range.startRowIndex as number; row < end; row++) {
          while (sheet.formats.length <= row) sheet.formats.push([]);
          for (
            let c = range.startColumnIndex as number;
            c < (range.endColumnIndex as number);
            c++
          )
            (sheet.formats[row] as Array<object | undefined>)[c] = format;
        }
        return {};
      }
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
