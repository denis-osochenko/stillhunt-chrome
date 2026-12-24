/**
 * Applies a row map to the moved tab and to everything that names its cells
 * (excel LLD §6.3). The file must have passed `checkCompatible`.
 */
import { cellRef, MAX_ROW, parseRef } from "./cells";
import { translateFormula } from "./formula";
import { holders, mapFormula, sameName, type MapContext } from "./move-parts";
import { relKind } from "./package";
import { isMoved, mapRow, newRow, type RowMap } from "./row-map";
import type { SheetRow, Worksheet } from "./sheet";
import type { SheetRef, Workbook } from "./workbook";
import {
  attr,
  cloneElement,
  createElement,
  elements,
  removeAttr,
  setAttr,
  setText,
  textOf,
  walk,
  type XmlElement,
} from "./xml";

interface Range {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

function parseRange(text: string): Range | null {
  const [a = "", b] = text.split(":");
  const from = parseRef(a);
  const to = b === undefined ? from : parseRef(b);
  if (!from || !to) return null;
  return { left: from.col, right: to.col, top: from.row, bottom: to.row };
}

function renderRange({ left, right, top, bottom }: Range): string {
  const a = cellRef(top, left);
  const b = cellRef(bottom, right);
  return a === b ? a : `${a}:${b}`;
}

const grow = (row: number, map: RowMap): number =>
  Math.min(row + (map.inserted ? 1 : 0), MAX_ROW);

/** Each row of the range mapped on its own, joined back into runs. */
function mapRange(range: Range, map: RowMap): Range[] {
  const spans: [number, number][] = [];
  if (range.top <= 1) spans.push([1, 1]);
  const last = Math.min(range.bottom, map.jobEnd);
  for (let row = Math.max(range.top, 2); row <= last; row++) {
    const at = mapRow(row, map);
    spans.push([at, at]);
  }
  const below = Math.max(range.top, map.jobEnd + 1, 2);
  if (below <= range.bottom)
    spans.push([grow(below, map), grow(range.bottom, map)]);
  // The new row joins what the old row 2 was part of.
  if (map.inserted && range.top <= 2 && range.bottom >= 2)
    spans.push([newRow(map), newRow(map)]);
  spans.sort((a, b) => a[0] - b[0]);
  const out: Range[] = [];
  for (const [top, bottom] of spans) {
    const open = out[out.length - 1];
    if (open && top <= open.bottom + 1)
      open.bottom = Math.max(open.bottom, bottom);
    else out.push({ ...range, top, bottom });
  }
  return out;
}

const mapSqref = (sqref: string, map: RowMap): string =>
  sqref
    .trim()
    .split(/\s+/)
    .flatMap((text) => {
      const range = parseRange(text);
      return range ? mapRange(range, map).map(renderRange) : [text];
    })
    .join(" ");

const anchorRow = (sqref: string): number =>
  parseRange(sqref.trim().split(/\s+/)[0] ?? "")?.top ?? 1;

/** Moves where a rule applies; its relative references keep their offsets. */
function moveRule(rule: XmlElement, map: RowMap): void {
  const nodes = [...walk(rule)];
  const holder = nodes.find((n) => n.local === "sqref");
  const before = holder ? textOf(holder) : attr(rule, "sqref");
  if (before === undefined) return;
  const after = mapSqref(before, map);
  if (after === before) return;
  if (holder) setText(holder, after);
  else setAttr(rule, "sqref", after);
  const shift = anchorRow(after) - anchorRow(before);
  if (shift === 0) return;
  const move = (text: string): string => translateFormula(text, shift, 0);
  for (const node of nodes)
    if (/^(formula[12]?|f)$/.test(node.local) && elements(node).length === 0)
      setText(node, move(textOf(node)));
    else if (node.local === "cfvo") {
      const val = attr(node, "val");
      if (val !== undefined) setAttr(node, "val", move(val));
    }
}

/** The end of a filtered or sorted area follows the job rows; it never shrinks. */
function growRange(text: string, map: RowMap): string {
  const range = parseRange(text);
  if (!range) return text;
  const bottom =
    range.bottom > map.jobEnd
      ? grow(range.bottom, map)
      : Math.max(range.bottom, grow(map.jobEnd, map));
  return renderRange({ ...range, bottom });
}

/** `ref` of an element and of the sort records inside it. */
function growRefs(el: XmlElement, map: RowMap): void {
  for (const node of [el, ...walk(el)]) {
    const ref = attr(node, "ref");
    if (ref !== undefined) setAttr(node, "ref", growRange(ref, map));
  }
}

/** A comment's or merge's row: it has only one, so it just follows. */
function followRef(el: XmlElement, map: RowMap): void {
  const range = parseRange(attr(el, "ref") ?? "");
  if (!range) return;
  const top = mapRow(range.top, map);
  const bottom = range.bottom === range.top ? top : grow(range.bottom, map);
  setAttr(el, "ref", renderRange({ ...range, top, bottom }));
}

/** A link over several job rows becomes one link per row. */
function moveHyperlinks(list: XmlElement, map: RowMap): void {
  const out: XmlElement[] = [];
  for (const link of elements(list, "hyperlink")) {
    const range = parseRange(attr(link, "ref") ?? "");
    const split =
      range &&
      range.top !== range.bottom &&
      range.top <= map.jobEnd &&
      range.bottom > 1;
    if (!split) {
      followRef(link, map);
      out.push(link);
      continue;
    }
    for (let row = range.top; row <= range.bottom; row++) {
      const copy = cloneElement(link);
      const at = mapRow(row, map);
      setAttr(copy, "ref", renderRange({ ...range, top: at, bottom: at }));
      for (const a of copy.attrs)
        if (a.name.endsWith(":uid")) removeAttr(copy, a.name);
      out.push(copy);
    }
  }
  list.children = out;
}

/** Sparklines, conditional formats, validations and the other sheet-level areas. */
function moveAreas(root: XmlElement, map: RowMap): void {
  for (const el of elements(root)) {
    switch (el.local) {
      case "sheetData":
        continue;
      case "conditionalFormatting":
      case "dataValidation":
      case "ignoredError":
      case "protectedRange":
        moveRule(el, map);
        continue;
      case "autoFilter":
      case "sortState":
        growRefs(el, map);
        continue;
      case "mergeCells":
        for (const merge of elements(el)) followRef(merge, map);
        continue;
      case "hyperlinks":
        moveHyperlinks(el, map);
        continue;
      case "sparkline":
        for (const node of elements(el, "sqref")) {
          const range = parseRange(textOf(node));
          if (!range) continue;
          const at = mapRow(range.top, map);
          setText(node, renderRange({ ...range, top: at, bottom: at }));
        }
        continue;
      default:
        moveAreas(el, map);
    }
  }
}

/** A row's notes: the VML shape that draws each one moves with it. */
const moveVml = (vml: string, map: RowMap): string =>
  vml.replace(/<x:ClientData\b[\s\S]*?<\/x:ClientData>/g, (block) => {
    const row = /<x:Row>\s*(\d+)\s*<\/x:Row>/.exec(block);
    if (!row) return block;
    const from = Number(row[1]) + 1;
    const delta = mapRow(from, map) - from;
    return block
      .replace(row[0], `<x:Row>${from - 1 + delta}</x:Row>`)
      .replace(
        /(<x:Anchor>)([^<]*)(<\/x:Anchor>)/,
        (_, open: string, list: string, close: string) => {
          const parts = list.split(",");
          // Columns and offsets come in pairs: rows are the 3rd and 7th.
          for (const i of [2, 6])
            if (parts[i] !== undefined)
              parts[i] = parts[i].replace(/\d+/, (n) =>
                String(Math.max(0, Number(n) + delta)),
              );
          return open + parts.join(",") + close;
        },
      );
  });

/** A picture or shape inside one job row goes with it. */
function moveAnchors(root: XmlElement, map: RowMap): void {
  const cell = (anchor: XmlElement, end: "from" | "to") => {
    const at = elements(anchor, end)[0];
    const row = at && elements(at, "row")[0];
    const off = at && elements(at, "rowOff")[0];
    return row ? { el: row, row: Number(textOf(row)), off: textOf(off) } : null;
  };
  for (const anchor of elements(root)) {
    const nested =
      anchor.local === "AlternateContent" ? [...walk(anchor)] : [anchor];
    for (const node of nested) {
      const from = cell(node, "from");
      if (!from) continue;
      const to = cell(node, "to");
      const oneRow =
        !to ||
        to.row === from.row ||
        (to.row === from.row + 1 && Number(to.off) === 0);
      const row = from.row + 1;
      if (!oneRow || row < 2 || row > map.jobEnd) continue;
      const delta = mapRow(row, map) - row;
      setText(from.el, String(from.row + delta));
      if (to) setText(to.el, String(to.row + delta));
    }
  }
}

function moveRelated(wb: Workbook, sheet: SheetRef, map: RowMap): void {
  for (const rel of wb.pkg.rels(sheet.path)) {
    if (rel.external) continue;
    const kind = relKind(rel.type);
    if (kind === "comments" || kind === "threadedComment") {
      for (const node of walk(wb.pkg.xml(rel.target).root))
        if (node.local === "comment" || node.local === "threadedComment")
          followRef(node, map);
    } else if (kind === "vmlDrawing")
      wb.pkg.setText(rel.target, moveVml(wb.pkg.text(rel.target), map));
    else if (kind === "drawing") moveAnchors(wb.pkg.xml(rel.target).root, map);
    else if (kind === "table") growRefs(wb.pkg.xml(rel.target).root, map);
  }
}

function moveCells(sheet: Worksheet, map: RowMap): void {
  const template = sheet.rows.get(2);
  const rows = new Map<number, SheetRow>();
  for (const [number, row] of sheet.rows) {
    const at = mapRow(number, map);
    for (const c of row.cells.values())
      for (const f of elements(c, "f"))
        if (attr(f, "t") === "array") {
          const range = parseRange(attr(f, "ref") ?? "");
          if (range)
            setAttr(
              f,
              "ref",
              renderRange({
                ...range,
                top: range.top + at - number,
                bottom: range.bottom + at - number,
              }),
            );
        }
    rows.set(at, row);
  }
  if (map.inserted) rows.set(newRow(map), emptyRow(sheet, template));
  sheet.setRows(rows);
  sheet.updateDimension();
}

/** A new row looking like the one that was at the top. */
function emptyRow(sheet: Worksheet, like: SheetRow | undefined): SheetRow {
  const el = createElement(sheet.root, "row", {});
  for (const name of ["s", "customFormat", "ht", "customHeight"]) {
    const value = like && attr(like.el, name);
    if (value !== undefined) setAttr(el, name, value);
  }
  const cells = new Map<number, XmlElement>();
  for (const [col, c] of like?.cells ?? []) {
    const style = attr(c, "s");
    if (style === undefined) continue;
    const made = createElement(el, "c", { r: "", s: style });
    cells.set(col, made);
    el.children.push(made);
  }
  return { el, cells };
}

export function moveRows(wb: Workbook, main: string, map: RowMap): void {
  if (!isMoved(map)) return;
  const sheet = wb.sheets.find((s) => sameName(s.name, main));
  if (!sheet) return;
  const moved = wb.worksheet(sheet);
  moved.explicit();
  // A shared formula is one text for many places: give each its own first.
  moved.expandShared(() => true);
  for (const other of wb.sheets)
    if (other.kind === "worksheet" && other !== sheet)
      wb.worksheet(other).expandShared((formula) => formula.includes("!"));

  const ctx: MapContext = {
    main,
    sheets: wb.sheets.map((s) => s.name),
    map,
  };
  for (const holder of holders(wb, main)) {
    const result = mapFormula(holder.text, holder, ctx);
    if ("text" in result && result.text !== holder.text)
      holder.write(result.text);
  }
  for (const name of wb.definedNames())
    if (
      name.name === "_xlnm._FilterDatabase" &&
      sameName(wb.sheets[name.localSheetId ?? -1]?.name, main)
    )
      setText(
        name.el,
        name.value.replace(
          /\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)/,
          (_, c1: string, r1: string, c2: string, r2: string) => {
            const grown = parseRange(growRange(`${c1}${r1}:${c2}${r2}`, map));
            return `$${c1}$${r1}:$${c2}$${grown?.bottom ?? r2}`;
          },
        ),
      );

  moveAreas(moved.root, map);
  moveRelated(wb, sheet, map);
  moveCells(moved, map);
  wb.requestRecalc();
}
