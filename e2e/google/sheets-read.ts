/** `spreadsheets.get` with its `fields` mask. */
import {
  type Area,
  type CellData,
  type Json,
  type Sheet,
  type Spreadsheet,
  areaOf,
  grid,
  render,
} from "./sheets-model";

// --- spreadsheets.get and its `fields` mask ---

export type Mask = Map<string, Mask>;

/** `a.b,c(d,e)` as a tree; an empty node means everything below it. */
export function parseMask(fields: string): Mask {
  const tokens = fields.match(/[(),./]|[^(),./\s]+/g) ?? [];
  let i = 0;
  const list = (into: Mask): Mask => {
    do {
      let node = into;
      for (;;) {
        const name = tokens[i++] ?? "";
        let next = node.get(name);
        if (!next) node.set(name, (next = new Map()));
        node = next;
        if (tokens[i] !== "." && tokens[i] !== "/") break;
        i++;
      }
      if (tokens[i] === "(") {
        i++;
        list(node);
        i++; // ")"
      }
    } while (tokens[i] === "," && ++i);
    return into;
  };
  return list(new Map());
}

export function applyMask(value: unknown, mask: Mask): unknown {
  if (mask.size === 0 || mask.has("*")) return value;
  if (Array.isArray(value)) return value.map((v) => applyMask(v, mask));
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .filter(([key]) => mask.has(key))
      .map(([key, v]) => [key, applyMask(v, mask.get(key) as Mask)]),
  );
}

export function cellResource(cell: CellData | undefined): Json {
  if (!cell) return {};
  const shown = render(cell, "FORMATTED_VALUE");
  return {
    ...cell,
    ...(cell.userEnteredValue
      ? {
          effectiveValue: cell.userEnteredValue,
          formattedValue: String(shown),
        }
      : {}),
    ...(cell.userEnteredFormat
      ? { effectiveFormat: cell.userEnteredFormat }
      : {}),
  };
}

export function gridData(area: Area): Json {
  const rows = grid(area, cellResource);
  while (rows.length > 0 && rows.at(-1)?.every((c) => !Object.keys(c).length))
    rows.pop();
  return {
    ...(area.r0 > 0 ? { startRow: area.r0 } : {}),
    ...(area.c0 > 0 ? { startColumn: area.c0 } : {}),
    rowData: rows.map((values) => ({ values })),
  };
}

export const sheetProperties = (s: Sheet, index: number): Json => ({
  sheetId: s.sheetId,
  title: s.title,
  index,
  sheetType: "GRID",
  gridProperties: {
    rowCount: s.rowCount,
    columnCount: s.columnCount,
    ...(s.frozenRowCount > 0 ? { frozenRowCount: s.frozenRowCount } : {}),
  },
});

export function getSpreadsheet(
  book: Spreadsheet,
  query: URLSearchParams,
): unknown {
  const areas = query.getAll("ranges").map((r) => areaOf(book, r));
  const fields = query.get("fields");
  const withData =
    query.get("includeGridData") === "true" ||
    (fields?.includes("data") ?? false);
  const full = {
    spreadsheetId: book.id,
    properties: { title: book.title, locale: "en_US" },
    sheets: book.sheets
      .filter((s) => areas.length === 0 || areas.some((a) => a.sheet === s))
      .map((s) => ({
        properties: sheetProperties(s, book.sheets.indexOf(s)),
        ...(withData
          ? {
              data: (areas.length > 0
                ? areas.filter((a) => a.sheet === s)
                : [areaOf(book, `'${s.title.replace(/'/g, "''")}'`)]
              ).map(gridData),
            }
          : {}),
      })),
  };
  return fields ? applyMask(full, parseMask(fields)) : full;
}
