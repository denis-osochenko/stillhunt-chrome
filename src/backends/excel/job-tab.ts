/** What belongs to rows of the job tab without being in its cells: comments, links, merged cells, tables, pictures (Excel storage HLD §5). */
import type { Book } from "./xlsx/book";
import { FIRST, mapRows, mapSqref, PARTIAL, type RowMove } from "./moves";
import {
  parseArea,
  parseBox,
  quoteSheet,
  writeArea,
  writeBox,
  type Box,
} from "./xlsx/refs";
import { unsupported } from "./xlsx/problem";
import type { XmlElement } from "./xlsx/xml";

const TABLE = "a table that covers only some of the job rows";
const TOTALS = "a table with a totals row";
const MERGED = "cells merged across job rows";
const CONTROLS = "form controls in the job tab";

/** Parts and elements of the job tab whose place cannot follow the rows. */
const REFUSED_PARTS: Record<string, string> = {
  pivotTable: "a pivot table in the job tab",
  tableSingleCells: "an XML map in the job tab",
  ctrlProp: CONTROLS,
};
const REFUSED_ELEMENTS: Record<string, string> = {
  controls: CONTROLS,
  scenarios: "scenarios in the job tab",
};

/** Content of the whole workbook that a change would break or make untrue. */
export function refuseUnsafe(book: Book): void {
  const { pkg } = book;
  if (
    book.partOf("vbaProject") ||
    pkg.contentTypes().some((t) => /macroEnabled/i.test(t))
  )
    throw unsupported("macros");
  if (
    pkg.relationships("").some((r) => r.type === "origin") ||
    pkg.names().some((n) => /^_xmlsignatures\//i.test(n))
  )
    throw unsupported("a digital signature");
  if (book.partOf("revisionHeaders"))
    throw unsupported("tracked changes of a shared workbook");
  for (const r of pkg.relationships(book.main.part)) {
    const what = REFUSED_PARTS[r.type];
    if (what !== undefined) throw unsupported(what);
  }
  for (const el of pkg.root(book.main.part).deep()) {
    if (el.name === "row") continue;
    const what = REFUSED_ELEMENTS[el.name];
    if (what !== undefined) throw unsupported(what);
  }
}

export class JobTab {
  private readonly part: string;
  private readonly sheet: XmlElement;

  constructor(
    private readonly book: Book,
    private readonly move: RowMove,
  ) {
    this.part = book.main.part;
    this.sheet = book.pkg.root(this.part);
  }

  run(): void {
    this.merged();
    this.tables();
    this.places();
    this.links();
    for (const r of this.book.pkg.relationships(this.part)) {
      if (r.external || !this.book.pkg.has(r.target)) continue;
      if (r.type === "comments") this.refs(r.target, "comment");
      else if (r.type === "threadedComment")
        this.refs(r.target, "threadedComment");
      else if (r.type === "vmlDrawing") this.notes(r.target);
      else if (r.type === "drawing") this.pictures(r.target);
    }
  }

  private set(part: string, el: XmlElement, name: string, value: string): void {
    if (el.attr(name) === value) return;
    this.book.pkg.edit(part);
    el.set(name, value);
  }

  private touches(b: Box): boolean {
    return b.r2 >= FIRST && b.r1 <= this.move.last;
  }

  private merged(): void {
    for (const el of this.sheet.first("mergeCells")?.elements() ?? []) {
      const b = parseBox(el.attr("ref") ?? "");
      if (b === null) continue;
      const [r1, r2] = [this.move.to(b.r1), this.move.to(b.r2)];
      // Below the list a block may stay as long as its rows stay together.
      if (b.r1 !== b.r2 && (this.touches(b) || r2 - r1 !== b.r2 - b.r1))
        throw unsupported(MERGED);
      this.set(this.part, el, "ref", writeBox({ ...b, r1, r2 }));
    }
  }

  private tables(): void {
    for (const r of this.book.pkg.relationships(this.part)) {
      if (r.type !== "table") continue;
      const root = this.book.pkg.root(r.target);
      const b = parseBox(root.attr("ref") ?? "");
      if (b === null) continue;
      if (this.touches(b) || b.r1 < FIRST) {
        if (Number(root.attr("totalsRowCount") ?? 0) > 0)
          throw unsupported(TOTALS);
        if (b.r1 !== 1 || b.r2 < this.move.last) throw unsupported(TABLE);
        // The mark of a table that has no rows yet.
        if (this.move.moves && root.attr("insertRow") !== undefined) {
          this.book.pkg.edit(r.target);
          root.set("insertRow", null);
        }
      }
      for (const el of [
        root,
        root.first("autoFilter"),
        root.first("sortState"),
      ])
        if (el) this.grow(r.target, el);
    }
    for (const el of [
      this.sheet.first("autoFilter"),
      this.sheet.first("sortState"),
    ])
      if (el) this.grow(this.part, el);
    this.filterName();
  }

  /** Excel keeps the range of a tab's filter under a hidden name too. */
  private filterName(): void {
    const { root, part, main } = this.book;
    const area = parseArea(this.sheet.first("autoFilter")?.attr("ref") ?? "");
    const at = root
      .first("sheets")
      ?.elements()
      .findIndex((s) => s.attr("name") === main.title);
    const name = root
      .first("definedNames")
      ?.elements()
      .find(
        (n) =>
          n.attr("name")?.toLowerCase() === "_xlnm._filterdatabase" &&
          n.attr("localSheetId") === String(at),
      );
    if (area === null || name === undefined || !this.move.moves) return;
    const fixed = writeArea({
      ...area,
      cols: area.cols && [
        { ...area.cols[0], fixed: true },
        { ...area.cols[1], fixed: true },
      ],
      rows: area.rows && [
        { ...area.rows[0], fixed: true },
        { ...area.rows[1], fixed: true },
      ],
    });
    const text = `${quoteSheet(main.title)}!${fixed}`;
    if (name.text === text) return;
    this.book.pkg.edit(part);
    name.text = text;
  }

  /** A range that ends with the list still does after an added job; any other one stays. */
  private grow(part: string, el: XmlElement): void {
    const b = parseBox(el.attr("ref") ?? "");
    if (b === null) return;
    // One row is the header alone: the list was empty.
    const rows =
      b.r1 < FIRST && b.r2 >= this.move.last
        ? [b.r1, Math.max(b.r2, this.move.newLast)]
        : mapRows(b.r1, b.r2, { ...this.move, to: (r) => r });
    if (rows === PARTIAL) return;
    const [r1, r2] = rows as [number, number];
    this.set(part, el, "ref", writeBox({ ...b, r1, r2 }));
  }

  /** Lists of places: protected ranges, ignored errors, watched cells. */
  private places(): void {
    for (const list of ["protectedRanges", "ignoredErrors", "cellWatches"])
      for (const el of this.sheet.first(list)?.elements() ?? [])
        for (const name of ["sqref", "r"]) {
          const at = el.attr(name);
          if (at !== undefined)
            this.set(this.part, el, name, mapSqref(at, this.move));
        }
  }

  private links(): void {
    const list = this.sheet.first("hyperlinks");
    for (const el of list?.elements() ?? []) {
      const at = el.attr("ref") ?? "";
      const next = mapSqref(at, this.move);
      if (list === undefined || next === at) continue;
      this.book.pkg.edit(this.part);
      // One link holds one range: a link over several jobs becomes one for each piece.
      const [first = "", ...more] = next.split(" ");
      el.set("ref", first);
      const place = list.children.indexOf(el) + 1;
      const copies = more.map((ref) => el.clone().set("ref", ref));
      list.children.splice(place, 0, ...copies);
    }
  }

  private refs(part: string, name: string): void {
    for (const el of this.book.pkg.root(part).deep()) {
      const at = el.name === name ? el.attr("ref") : undefined;
      if (at !== undefined) this.set(part, el, "ref", mapSqref(at, this.move));
    }
  }

  /** The boxes of comments. This old format need not be well-formed XML, so it is changed as text. */
  private notes(part: string): void {
    const { pkg } = this.book;
    const text = pkg.text(part) ?? "";
    const next = text.replace(
      /<(\w+:)?ClientData\b[^>]*ObjectType="(\w+)"[^>]*>[^]*?<\/(?:\w+:)?ClientData>/g,
      (data, _prefix, type) => {
        if (type !== "Note") {
          if (type === "Pict") return data as string;
          throw unsupported(CONTROLS);
        }
        const row = /<(?:\w+:)?Row>\s*(\d+)\s*</.exec(data as string);
        if (row === null) return data as string;
        const from = Number(row[1]) + 1;
        const by = this.move.to(from) - from;
        if (by === 0) return data as string;
        return (data as string)
          .replace(row[0], row[0].replace(/\d+/, String(from + by - 1)))
          .replace(
            /(<(?:\w+:)?Anchor>)([^<]*)/,
            (_all, tag: string, anchor: string) => {
              // Left column, offset, top row, offset, right column, offset, bottom row, offset.
              const n = anchor.split(",").map((v) => Number(v.trim()));
              for (const i of [2, 6]) n[i] = Math.max(0, (n[i] ?? 0) + by);
              return tag + n.join(", ");
            },
          );
      },
    );
    pkg.setText(part, next);
  }

  /** A picture placed in one job's row goes along with it; anything larger floats where it is. */
  private pictures(part: string): void {
    for (const anchor of this.book.pkg.root(part).elements()) {
      if (anchor.first("pic") === undefined) continue;
      if (anchor.attr("editAs") === "absolute") continue;
      const rows = ["from", "to"].flatMap(
        (name) => anchor.first(name)?.first("row") ?? [],
      );
      const [top, bottom] = rows.map((r) => Number(r.text) + 1);
      if (top === undefined || (bottom ?? top) !== top) continue;
      const next = this.move.to(top);
      if (next === top) continue;
      this.book.pkg.edit(part);
      for (const r of rows) r.text = String(next - 1);
    }
  }
}

/** Rows a job cannot be added in although their cells are empty: something is attached to them. */
export function occupiedRows(book: Book): (row: number) => boolean {
  const { pkg, main } = book;
  const boxes: (Box | null)[] = [];
  const sheet = pkg.root(main.part);
  for (const list of ["mergeCells", "hyperlinks"])
    for (const el of sheet.first(list)?.elements() ?? [])
      boxes.push(parseBox(el.attr("ref") ?? ""));
  for (const r of pkg.relationships(main.part))
    if (r.type === "comments" && pkg.has(r.target))
      for (const el of pkg.root(r.target).deep())
        if (el.name === "comment") boxes.push(parseBox(el.attr("ref") ?? ""));
  return (row) => boxes.some((b) => b && b.r1 <= row && row <= b.r2);
}
