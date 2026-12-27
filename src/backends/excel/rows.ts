/** Changes to the job tab: values of cells, a new job, the order of the rows (Excel storage HLD §3, §5). */
import { localDateToSerial } from "@/tracker/dates";
import type { Cell } from "@/tracker/parse";
import { TrackerError } from "@/errors";
import type { CellEdit, TrackerDocument } from "../ops/table-ops";
import { JobTab, occupiedRows } from "./job-tab";
import { FIRST, type RowMove } from "./moves";
import { References } from "./references";
import { text } from "./tables";
import type { Book } from "./xlsx/book";
import { DAYS_1904, writeValue } from "./xlsx/cell-values";
import { parseBox } from "./xlsx/refs";
import type { XmlElement } from "./xlsx/xml";

/** Excel calls a file with a longer text in a cell damaged. */
const MAX_TEXT = 32_767;
const ISO_DATE = /^\d{4}-\d\d-\d\d$/;

/** The last row of the list; 1 when there is no job. */
export const lastRow = (doc: TrackerDocument): number =>
  Math.max(1, doc.tables.main.length);

/** Carries out a move: what points at the rows first, then the rows. */
function moveJobs(book: Book, move: RowMove): void {
  new References(book, move).run();
  new JobTab(book, move).run();
  book.pkg.edit(book.main.part);
  book.grid(book.main).moveRows(move.to);
  // The list of formula cells in the order to calculate them; optional, and wrong now.
  const chain = book.partOf("calcChain");
  if (chain !== undefined) book.pkg.remove(chain, book.part);
}

/** Puts the jobs in `order`: at each position the index of the job that goes there (0 is row 2). */
export function sortRows(book: Book, last: number, order: number[]): void {
  const place = new Map(order.map((from, to) => [from + FIRST, to + FIRST]));
  moveJobs(book, {
    moves: true,
    last,
    newLast: last,
    end: last,
    to: (r) => place.get(r) ?? r,
  });
}

function setText(book: Book, cell: XmlElement, value: string): void {
  if (value.length > MAX_TEXT)
    throw new TrackerError(
      "SchemaInvalid",
      `A cell holds ${MAX_TEXT.toLocaleString("en-GB")} characters at most.`,
    );
  book.pkg.edit(book.main.part);
  writeValue(cell, value);
}

function setDate(book: Book, cell: XmlElement, value: string): void {
  if (!ISO_DATE.test(value)) return setText(book, cell, value);
  book.pkg.edit(book.main.part);
  writeValue(cell, localDateToSerial(value) - (book.date1904 ? DAYS_1904 : 0));
  const style = Number(cell.attr("s") ?? 0);
  const dated = book.styles.asDate(style);
  if (dated !== style) cell.set("s", dated);
}

/** A web link on a cell whose text was the address goes to the new address; without one it is taken off. */
function followLink(book: Book, edit: CellEdit, before: string): void {
  const { pkg, main } = book;
  const list = pkg.root(main.part).first("hyperlinks");
  const [row, col] = [edit.rowIndex + 1, edit.columnIndex + 1];
  const link = list?.elements().find((el) => {
    const b = parseBox(el.attr("ref") ?? "");
    return b && b.r1 === row && b.r2 === row && b.c1 === col && b.c2 === col;
  });
  if (list === undefined || link === undefined) return;
  const id = link.prefixed("id");
  const rels = pkg.relationships(main.part);
  const rel = rels.find((r) => r.id === id);
  const plain = (s: string): string => s.trim().replace(/\/$/, "");
  // Excel keeps the part of an address after `#` apart.
  const place = link.attr("location");
  const address = `${rel?.target}${place ? `#${place}` : ""}`;
  if (!rel?.external || plain(address) !== plain(before)) return;
  pkg.edit(main.part);
  const next = edit.value.trim();
  if (/^https?:\/\/\S+$/i.test(next)) {
    link.setPrefixed("id", pkg.relate(main.part, "hyperlink", next, true));
    link.set("location", null);
    if (link.attr("display") !== undefined) link.set("display", next);
  } else {
    list.remove(link);
    // An empty list is not allowed.
    if (list.elements().length === 0) pkg.edit(main.part).remove(list);
  }
  const used = list.elements().some((el) => el.prefixed("id") === id);
  if (!used) pkg.editRelationships(main.part).remove(rel.element);
}

/** Writes cells of jobs. */
export function writeCells(
  book: Book,
  doc: TrackerDocument,
  edits: readonly CellEdit[],
): void {
  const grid = book.grid(book.main);
  for (const e of edits) {
    const [row, col] = [e.rowIndex + 1, e.columnIndex + 1];
    const before = text(doc.tables.main[e.rowIndex]?.[e.columnIndex]);
    if (e.value === "" && grid.cell(row, col) === undefined) continue;
    book.pkg.edit(book.main.part);
    const cell = grid.ensure(row, col);
    if (e.isDate) setDate(book, cell, e.value);
    else {
      setText(book, cell, e.value);
      followLink(book, e, before);
    }
  }
  grid.fitDimension();
}

/**
 * Adds a job. It is written below the last one, where cells may be prepared for it, and goes to its place from there.
 * `order` counts the new job as 0 and the others from 1.
 */
export function addJob(
  book: Book,
  doc: TrackerDocument,
  cells: readonly Cell[],
  dateColumns: readonly number[],
  order: number[] | null,
): void {
  const last = lastRow(doc);
  const occupied = occupiedRows(book);
  let row = last + 1;
  while (occupied(row)) row++;
  book.pkg.edit(book.main.part);
  const grid = book.grid(book.main);
  copyStyles(book, last, row);
  cells.forEach((value, i) => {
    const there = grid.cell(row, i + 1);
    const isDate = dateColumns.includes(i);
    // A formula prepared for the next job stays, unless the job brings its own value.
    if (there?.first("f") && (text(value) === "" || isDate)) return;
    if (text(value) === "" && there === undefined) return;
    const cell = grid.ensure(row, i + 1);
    (isDate ? setDate : setText)(book, cell, String(value ?? ""));
  });
  const place = new Map(
    (order ?? Array.from({ length: last }, (_, i) => i)).map((from, to) => [
      from === 0 ? row : from + 1,
      to + FIRST,
    ]),
  );
  moveJobs(book, {
    moves: true,
    last,
    newLast: last + 1,
    end: row,
    // Rows left out because something is attached to them end up below the longer list.
    to: (r) => place.get(r) ?? (r > last && r < row ? r + 1 : r),
  });
}

/** Gives the cells of a new row the look its column has: what the last two jobs share. */
function copyStyles(book: Book, last: number, row: number): void {
  if (last < FIRST) return;
  const grid = book.grid(book.main);
  for (const [col, above] of grid.row(last)) {
    const style = above.attr("s");
    if (style === undefined || grid.cell(row, col) !== undefined) continue;
    const other = last > FIRST ? grid.cell(last - 1, col) : above;
    if (other?.attr("s") !== style) continue;
    grid.ensure(row, col).set("s", style);
  }
}
