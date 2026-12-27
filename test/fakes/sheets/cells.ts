/** One cell as the API's CellData, and the row moves every per-cell record follows. */
import type { Cell } from "@/tracker/parse";
import type { FakeSheet, FakeSpreadsheet, Json } from "./model";
import { hexToRgb, rgbToHex, setFill, unsupported } from "./model";

/** What a cell holds besides its value, number format and fill. */
export interface CellExtra {
  note?: string;
  /** The rest of userEnteredFormat (text format, alignment…). */
  style?: Json;
  textFormatRuns?: unknown[];
  dataValidation?: Json;
}

/** The fields mask of a row read whole, and written back whole. */
export const ROW_FIELDS = [
  "userEnteredValue",
  "userEnteredFormat",
  "note",
  "textFormatRuns",
  "dataValidation",
];

function valueData(sheet: FakeSheet, r: number, c: number): Json | undefined {
  const formula = sheet.formulas[`${r}:${c}`];
  if (formula !== undefined) return { formulaValue: formula };
  const v = sheet.values[r]?.[c];
  if (typeof v === "number") return { numberValue: v };
  if (typeof v === "boolean") return { boolValue: v };
  return typeof v === "string" && v !== "" ? { stringValue: v } : undefined;
}

export function cellData(sheet: FakeSheet, r: number, c: number): Json {
  const extra = sheet.extras[`${r}:${c}`] ?? {};
  const numberFormat = sheet.formats[r]?.[c];
  const fill = sheet.fills[r]?.[c];
  const format: Json = {
    ...structuredClone(extra.style ?? {}),
    ...(numberFormat ? { numberFormat: structuredClone(numberFormat) } : {}),
    ...(fill ? { backgroundColor: hexToRgb(fill) } : {}),
  };
  const value = valueData(sheet, r, c);
  return {
    ...(value ? { userEnteredValue: value } : {}),
    ...(Object.keys(format).length > 0 ? { userEnteredFormat: format } : {}),
    ...(extra.note !== undefined ? { note: extra.note } : {}),
    ...(extra.textFormatRuns
      ? { textFormatRuns: structuredClone(extra.textFormatRuns) }
      : {}),
    ...(extra.dataValidation
      ? { dataValidation: structuredClone(extra.dataValidation) }
      : {}),
  };
}

/** One row's cells up to the last that holds anything. */
export function rowCells(sheet: FakeSheet, r: number): Json[] {
  const out = Array.from({ length: sheet.columnCount }, (_, c) =>
    cellData(sheet, r, c),
  );
  while (out.length > 0 && Object.keys(out.at(-1) as Json).length === 0)
    out.pop();
  return out;
}

export function setFormat(
  sheet: FakeSheet,
  r: number,
  c: number,
  numberFormat: object | undefined,
): void {
  while (sheet.formats.length <= r) sheet.formats.push([]);
  (sheet.formats[r] as Array<object | undefined>)[c] = numberFormat;
}

export function setValue(
  sheet: FakeSheet,
  r: number,
  c: number,
  v: Cell,
): void {
  while (sheet.values.length <= r) sheet.values.push([]);
  const row = sheet.values[r] as Cell[];
  while (row.length <= c) row.push(null);
  row[c] = v;
  Reflect.deleteProperty(sheet.formulas, `${r}:${c}`);
  Reflect.deleteProperty(sheet.shown, `${r}:${c}`);
}

function patchExtra(
  sheet: FakeSheet,
  key: string,
  field: keyof CellExtra,
  value: unknown,
): void {
  const extra: Json = { ...sheet.extras[key] };
  if (value === undefined) Reflect.deleteProperty(extra, field);
  else extra[field] = structuredClone(value);
  if (Object.keys(extra).length > 0) sheet.extras[key] = extra;
  else Reflect.deleteProperty(sheet.extras, key);
}

/** Applies the fields of one updateCells cell; a field named in the mask and absent is cleared. */
export function writeCell(
  ss: FakeSpreadsheet,
  sheet: FakeSheet,
  r: number,
  c: number,
  data: Json,
  fields: string[],
): void {
  const key = `${r}:${c}`;
  const format = data.userEnteredFormat as Json | undefined;
  for (const field of fields) {
    switch (field) {
      case "userEnteredValue": {
        const uev = data.userEnteredValue as Json | undefined;
        if (uev === undefined) setValue(sheet, r, c, null);
        else if ("formulaValue" in uev) {
          const formula = uev.formulaValue as string;
          setValue(sheet, r, c, ss.computed[formula] ?? "");
          sheet.formulas[key] = formula;
        } else if ("stringValue" in uev)
          setValue(sheet, r, c, uev.stringValue as string);
        else if ("numberValue" in uev)
          setValue(sheet, r, c, uev.numberValue as number);
        else if ("boolValue" in uev)
          setValue(sheet, r, c, uev.boolValue as boolean);
        else unsupported(`userEnteredValue ${JSON.stringify(uev)}`);
        break;
      }
      case "userEnteredFormat.numberFormat":
        setFormat(sheet, r, c, format?.numberFormat as object | undefined);
        break;
      case "userEnteredFormat.backgroundColor":
        setFill(
          sheet,
          r,
          c,
          rgbToHex(format?.backgroundColor as Json | undefined),
        );
        break;
      case "userEnteredFormat": {
        const { numberFormat, backgroundColor, ...style }: Json = format ?? {};
        setFormat(sheet, r, c, numberFormat as object | undefined);
        setFill(sheet, r, c, rgbToHex(backgroundColor as Json | undefined));
        patchExtra(
          sheet,
          key,
          "style",
          Object.keys(style).length > 0 ? style : undefined,
        );
        break;
      }
      case "note":
      case "textFormatRuns":
      case "dataValidation":
        patchExtra(sheet, key, field, data[field]);
        break;
      default:
        unsupported(`updateCells field ${field}`);
    }
  }
}

/** Moves every "row:col" record with its row; a row mapped to undefined is gone. */
function remap<T>(
  record: Record<string, T>,
  to: (row: number) => number | undefined,
): Record<string, T> {
  const out: Record<string, T> = {};
  for (const [key, value] of Object.entries(record)) {
    const [r, c] = key.split(":").map(Number) as [number, number];
    const row = to(r);
    if (row !== undefined) out[`${row}:${c}`] = value;
  }
  return out;
}

function remapAll(
  sheet: FakeSheet,
  to: (row: number) => number | undefined,
): void {
  sheet.formulas = remap(sheet.formulas, to);
  sheet.shown = remap(sheet.shown, to);
  sheet.extras = remap(sheet.extras, to);
}

const grids = (sheet: FakeSheet): unknown[][] => [
  sheet.values,
  sheet.formats,
  sheet.fills,
];

/** New rows take the formats of the row before (or after), as the API does. */
export function insertRows(
  sheet: FakeSheet,
  start: number,
  n: number,
  inheritFromBefore: boolean,
): void {
  const from = inheritFromBefore ? start - 1 : start;
  const inherited: Array<[number, CellExtra]> = Object.entries(sheet.extras)
    .filter(([key]) => Number(key.split(":")[0]) === from)
    .map(([key, x]) => [
      Number(key.split(":")[1]),
      {
        ...(x.style ? { style: x.style } : {}),
        ...(x.dataValidation ? { dataValidation: x.dataValidation } : {}),
      },
    ]);
  const format = sheet.formats[from] ?? [];
  const fill = sheet.fills[from] ?? [];
  const blank = <T>(make: () => T): T[] => Array.from({ length: n }, make);
  if (start <= sheet.values.length)
    sheet.values.splice(start, 0, ...blank(() => []));
  if (start <= sheet.formats.length)
    sheet.formats.splice(start, 0, ...blank(() => structuredClone(format)));
  if (start <= sheet.fills.length)
    sheet.fills.splice(start, 0, ...blank(() => structuredClone(fill)));
  remapAll(sheet, (r) => (r >= start ? r + n : r));
  for (let i = 0; i < n; i++)
    for (const [c, x] of inherited)
      if (Object.keys(x).length > 0)
        sheet.extras[`${start + i}:${c}`] = structuredClone(x);
  sheet.rowCount += n;
}

export function deleteRows(sheet: FakeSheet, start: number, end: number): void {
  const n = end - start;
  for (const grid of grids(sheet)) grid.splice(start, n);
  remapAll(sheet, (r) => (r < start ? r : r < end ? undefined : r - n));
  sheet.rowCount -= n;
}

export function moveRows(
  sheet: FakeSheet,
  start: number,
  end: number,
  dest: number,
): void {
  const n = end - start;
  const at = dest > start ? dest - n : dest;
  for (const grid of grids(sheet)) {
    while (grid.length < Math.max(end, dest)) grid.push([]);
    const moved = grid.splice(start, n);
    grid.splice(at, 0, ...moved);
  }
  remapAll(sheet, (r) => {
    if (r >= start && r < end) return r - start + at;
    const without = r >= end ? r - n : r;
    return without >= at ? without + n : without;
  });
}
