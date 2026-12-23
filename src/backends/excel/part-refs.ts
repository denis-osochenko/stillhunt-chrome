/** Parts around the sheets that name rows of the main tab: notes, pictures, tables, names, charts, pivots. */
import { unsupported } from "./file";
import { blockRefusal, mapFormula, type Context } from "./formula-refs";
import {
  areaName,
  cellName,
  keepable,
  mapRow,
  mapSpan,
  parseArea,
  parseCell,
} from "./refs";
import type { Workbook } from "./workbook";
import {
  child,
  descendants,
  elements,
  getAttr,
  setAttr,
  setText,
  textContent,
  type XElement,
} from "./xml";

/** Moves the `ref` of an area attribute; true when it changed. */
function moveRef(c: Context, el: XElement): boolean {
  const area = parseArea(getAttr(el, "ref") ?? "");
  if (!area || !c.pass.move) return false;
  const [r1, r2] = mapSpan(c.pass.move, area.r1, area.r2);
  setAttr(el, "ref", areaName({ ...area, r1, r2 }));
  return true;
}

async function comments(c: Context, book: Workbook, path: string) {
  const { move } = c.pass;
  if (!move) return;
  const { root } = await book.pkg.xml(path);
  for (const name of ["comment", "threadedComment"])
    for (const el of descendants(root, name)) {
      const at = parseCell(getAttr(el, "ref") ?? "");
      if (at) setAttr(el, "ref", cellName(mapRow(move, at.row), at.col));
    }
  book.pkg.touch(path);
}

/** The legacy boxes of notes, each tied to a 0-based row. */
async function noteBoxes(c: Context, book: Workbook, path: string) {
  const { root } = await book.pkg.xml(path).catch(() => {
    throw unsupported("comment boxes it can't read");
  });
  const { move } = c.pass;
  for (const data of descendants(root, "ClientData")) {
    if (getAttr(data, "ObjectType") !== "Note")
      throw unsupported("form controls or embedded objects");
    const row = child(data, "Row");
    if (!move || !row) continue;
    const from = Number(textContent(row).trim());
    const by = mapRow(move, from + 1) - 1 - from;
    if (by === 0) continue;
    setText(row, String(from + by));
    const anchor = child(data, "Anchor");
    if (anchor) {
      const v = textContent(anchor)
        .split(",")
        .map((n) => Number(n.trim()));
      // left column, dx, top row, dy, right column, dx, bottom row, dy
      for (const i of [2, 6]) v[i] = Math.max(0, (v[i] ?? 0) + by);
      setText(anchor, v.join(", "));
    }
    book.pkg.touch(path);
  }
}

/** A picture or shape that sits within one job's row moves with that job. */
async function drawing(c: Context, book: Workbook, path: string) {
  const { move, last } = c.pass;
  if (!move) return;
  const { root } = await book.pkg.xml(path);
  for (const anchor of elements(root)) {
    if (child(anchor, "graphicFrame")) continue; // charts stay put
    const from = child(anchor, "from");
    const to = child(anchor, "to");
    const fromRow = from && child(from, "row");
    if (!fromRow) continue;
    const toRow = to && child(to, "row");
    const r = Number(textContent(fromRow));
    if ((toRow && Number(textContent(toRow)) !== r) || r < 1 || r >= last)
      continue;
    const moved = String(mapRow(move, r + 1) - 1);
    setText(fromRow, moved);
    if (toRow) setText(toRow, moved);
    book.pkg.touch(path);
  }
}

async function table(c: Context, book: Workbook, path: string) {
  const { root } = await book.pkg.xml(path);
  if (getAttr(root, "tableType") === "queryTable")
    throw unsupported("a connected data query");
  const area = parseArea(getAttr(root, "ref") ?? "");
  if (!area) return;
  if (Number(getAttr(root, "totalsRowCount") ?? 0) > 0)
    throw unsupported("a table with a totals row");
  if (area.r1 !== 1 || getAttr(root, "headerRowCount") === "0")
    throw unsupported("a table that doesn't start at the header row");
  if (area.r2 < c.pass.last)
    throw unsupported("a table that doesn't take in every job");
  if (!c.pass.move) return;
  moveRef(c, root);
  const filter = child(root, "autoFilter");
  if (filter) moveRef(c, filter);
  book.pkg.touch(path);
}

async function mainParts(c: Context, book: Workbook) {
  for (const rel of await book.pkg.rels(book.main.path)) {
    if (rel.external) continue;
    if (rel.type === "comments" || rel.type === "threadedComment")
      await comments(c, book, rel.target);
    else if (rel.type === "vmlDrawing") await noteBoxes(c, book, rel.target);
    else if (rel.type === "drawing") await drawing(c, book, rel.target);
    else if (rel.type === "table") await table(c, book, rel.target);
    else if (rel.type === "pivotTable") throw unsupported("a pivot table");
    else if (rel.type === "queryTable")
      throw unsupported("a connected data query");
  }
}

function names(c: Context, book: Workbook) {
  for (const el of book.definedNames()) {
    const name = getAttr(el, "name") ?? "";
    if (name.startsWith("_xlnm.Print")) continue;
    const text = textContent(el);
    let next = text;
    if (name === "_xlnm._FilterDatabase") {
      // The filter's own range, moved as the filter is.
      const { move } = c.pass;
      const bang = text.lastIndexOf("!");
      const area = parseArea(text.slice(bang + 1));
      const tab = text
        .slice(0, bang)
        .replace(/^'|'$/g, "")
        .replace(/''/g, "'")
        .toLowerCase();
      if (move && area && tab === c.main) {
        const [r1, r2] = mapSpan(move, area.r1, area.r2);
        const abs = areaName({ ...area, r1, r2 }).replace(
          /([A-Z]+)(\d+)/g,
          "$$$1$$$2",
        );
        next = text.slice(0, bang + 1) + abs;
      }
    } else next = mapFormula(c, text, { onMain: false, what: "a named range" });
    if (c.pass.move && next !== text) {
      setText(el, next);
      book.pkg.touch(book.path);
    }
  }
}

async function chartsAndPivots(c: Context, book: Workbook) {
  for (const path of book.pkg.names()) {
    if (/\/charts\/[^/]+\.xml$/i.test(path)) {
      const { root } = await book.pkg.xml(path);
      for (const f of descendants(root, "f")) {
        const text = textContent(f);
        const next = mapFormula(c, text, { onMain: false, what: "a chart" });
        if (c.pass.move && next !== text) {
          setText(f, next);
          book.pkg.touch(path);
        }
      }
    } else if (/pivotCacheDefinition[^/]*\.xml$/i.test(path)) {
      const { root } = await book.pkg.xml(path);
      for (const source of descendants(root, "worksheetSource")) {
        if ((getAttr(source, "sheet") ?? "").toLowerCase() !== c.main) continue;
        const area = parseArea(getAttr(source, "ref") ?? "");
        if (!area) continue;
        if (!keepable(area.r1, area.r2, c.pass.last))
          throw blockRefusal("a pivot table");
        if (moveRef(c, source)) book.pkg.touch(path);
      }
    }
  }
}

export async function partReferences(
  c: Context,
  book: Workbook,
): Promise<void> {
  for (const path of book.pkg.names()) {
    if (/vbaProject/i.test(path)) throw unsupported("macros");
    if (/(^|\/)_xmlsignatures\//i.test(path))
      throw unsupported("a digital signature");
  }
  await mainParts(c, book);
  names(c, book);
  await chartsAndPivots(c, book);
}
