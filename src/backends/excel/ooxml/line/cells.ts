/** The cells of one row and its own attributes, read into a line and written from it. */
import { shiftRefs } from "../formula";
import { cellRef, MAX_COL, parseArea } from "../refs";
import { decodeEscapes, encodeEscapes } from "../strings";
import type { Workbook } from "../workbook";
import type { Worksheet } from "../worksheet";
import { escape, parseXml, type El } from "../xml";
import { LOOK, type LineCell, type RowLook, type Value } from "./line-data";
import { readRuns, runsXml } from "./rich";

/** The row as the worksheet holds it: its element is not part of what `Worksheet` offers. */
interface Slot {
  number: number;
  el: El | null;
  cells: readonly { col: number; el: El }[];
  changed: boolean;
}

function slotOf(sheet: Worksheet, row: number): Slot | undefined {
  for (const r of sheet.eachRow()) if (r.number === row) return r as Slot;
  return undefined;
}

export const cellsOf = (sheet: Worksheet, row: number): Slot["cells"] =>
  slotOf(sheet, row)?.cells ?? [];

/** The style a column shows in this row where the row has no cell. */
function bareStyle(sheet: Worksheet, row: number): (col: number) => number {
  const el = slotOf(sheet, row)?.el;
  const custom = el?.attr("customFormat");
  const own =
    custom === "1" || custom === "true" ? Number(el?.attr("s") ?? 0) : null;
  return (col) => own ?? sheet.columnStyle(col);
}

const LOOK_NAMES = Object.keys(LOOK) as (keyof typeof LOOK)[];

export function readLook(
  sheet: Worksheet,
  row: number,
  style: (style: number) => number,
): RowLook {
  const el = slotOf(sheet, row)?.el;
  const look: RowLook = {};
  for (const name of LOOK_NAMES) {
    const value = el?.attr(name);
    if (value !== undefined && LOOK[name](value)) look[name] = value;
  }
  const custom = el?.attr("customFormat");
  if (custom === "1" || custom === "true")
    look.style = style(Number(el?.attr("s") ?? 0));
  return look;
}

/** Gives the row these attributes, in place of the ones it has. */
export function writeLook(
  sheet: Worksheet,
  row: number,
  look: RowLook,
  style: number | undefined,
): void {
  const attrs = LOOK_NAMES.map((name) =>
    look[name] === undefined ? "" : ` ${name}="${escape(look[name])}"`,
  ).join("");
  const format = style === undefined ? "" : ` s="${style}" customFormat="1"`;
  let slot = slotOf(sheet, row);
  if (slot === undefined) {
    if (attrs + format === "") return;
    sheet.setCell(row, 1, `<${sheet.prefix}c r="${cellRef(row, 1)}"/>`);
    slot = slotOf(sheet, row) as Slot;
  }
  slot.el = parseXml(`<${sheet.prefix}row r="${row}"${attrs}${format}/>`);
  slot.changed = true;
  (sheet as unknown as { rowsChanged: boolean }).rowsChanged = true;
}

/** The first cell of every shared formula, by its number. */
function sharedMasters(
  sheet: Worksheet,
): Map<string, { row: number; col: number; f: string }> {
  const masters = new Map<string, { row: number; col: number; f: string }>();
  for (const { number, cells } of sheet.eachRow())
    for (const c of cells) {
      const f = c.el.child("f");
      if (f?.attr("t") === "shared" && f.text !== "")
        masters.set(f.attr("si") ?? "", { row: number, col: c.col, f: f.text });
    }
  return masters;
}

function readValue(wb: Workbook, el: El): Value | undefined {
  const type = el.attr("t") ?? "n";
  if (type === "inlineStr")
    return { t: "text", runs: readRuns(el.child("is"), wb.styles) };
  const v = el.child("v")?.text;
  if (v === undefined || (v === "" && type !== "str")) return undefined;
  if (type === "s")
    return { t: "text", runs: readRuns(sharedItem(wb, Number(v)), wb.styles) };
  if (type === "str") return { t: "text", runs: [{ t: decodeEscapes(v) }] };
  if (type === "b")
    return { t: "b", v: /^\s*(1|true)\s*$/i.test(v) ? "1" : "0" };
  if (type === "e" || type === "d") return { t: type, v };
  return Number.isFinite(Number(v))
    ? { t: "n", v: String(Number(v)) }
    : { t: "text", runs: [{ t: v }] };
}

function sharedItem(wb: Workbook, index: number): El | undefined {
  const part = wb.pkg.rels(wb.path).find((r) => r.kind === "sharedStrings");
  return part && wb.pkg.has(part.target)
    ? wb.pkg.xml(part.target).all("si")[index]
    : undefined;
}

export function readCells(
  wb: Workbook,
  sheet: Worksheet,
  row: number,
  style: (style: number) => number,
): LineCell[] {
  const masters = sharedMasters(sheet);
  const bare = bareStyle(sheet, row);
  const present = cellsOf(sheet, row).filter(
    // An empty cell that looks like no cell is none.
    ({ col, el }) =>
      col <= MAX_COL &&
      (el.children.length > 0 || Number(el.attr("s") ?? 0) !== bare(col)),
  );
  return present.map(({ col, el }) => {
    const cell: LineCell = { col, style: style(Number(el.attr("s") ?? 0)) };
    const value = readValue(wb, el);
    if (value !== undefined) cell.value = value;
    const f = el.child("f");
    const type = f?.attr("t");
    if (f === undefined || type === "dataTable") return cell;
    if (type === "shared") {
      const from = masters.get(f.attr("si") ?? "");
      if (from !== undefined)
        cell.formula = {
          text: shiftRefs(from.f, row - from.row, col - from.col),
        };
      return cell;
    }
    const area = type === "array" ? parseArea(f.attr("ref") ?? "") : null;
    cell.formula =
      area && area.top === row && area.bottom === row
        ? { text: f.text, array: Math.min(area.right, MAX_COL) - col }
        : { text: f.text };
    return cell;
  });
}

/** `from`: the row the formulas were read on. */
export function cellElement(
  prefix: string,
  cell: LineCell,
  style: number,
  row: number,
  from: number,
): string {
  const p = prefix;
  const ref = cellRef(row, cell.col);
  const open = `<${p}c r="${ref}"${style > 0 ? ` s="${style}"` : ""}`;
  const { value, formula } = cell;
  let f = "";
  if (formula !== undefined) {
    const array =
      formula.array === undefined
        ? ""
        : ` t="array" ref="${ref}${formula.array > 0 ? `:${cellRef(row, cell.col + formula.array)}` : ""}"`;
    f = `<${p}f${array}>${escape(shiftRefs(formula.text, row - from, 0))}</${p}f>`;
  }
  let type = "";
  let inner = f;
  if (value?.t === "text") {
    if (formula === undefined) {
      type = "inlineStr";
      inner = `<${p}is>${runsXml(value.runs, p)}</${p}is>`;
    } else {
      type = "str";
      const result = value.runs.map((r) => r.t).join("");
      inner = `${f}<${p}v>${escape(encodeEscapes(result))}</${p}v>`;
    }
  } else if (value !== undefined) {
    type = value.t === "n" ? "" : value.t;
    inner = `${f}<${p}v>${escape(value.v)}</${p}v>`;
  }
  const t = type === "" ? "" : ` t="${type}"`;
  return inner === "" ? `${open}/>` : `${open}${t}>${inner}</${p}c>`;
}
