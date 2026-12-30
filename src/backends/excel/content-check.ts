/**
 * Refuses a file with content whose references to jobs could not be kept (excel LLD §7). Runs at
 * every read, before anything is written.
 */
import type { Book, TabRef } from "./book";
import { unsupported } from "./ooxml/error";
import { FormulaMover, WHAT } from "./ooxml/move-formulas";
import { RowMover } from "./ooxml/move-parts";
import { parseSqref } from "./ooxml/refs";
import { RowMap } from "./ooxml/row-map";
import { unescape, type El } from "./ooxml/xml";

/** Roots of parts that `RowMover` handles, or that hold text and values but no references. */
const KNOWN_ROOTS = new Set([
  "workbook",
  "worksheet",
  "styleSheet",
  "sst",
  "theme",
  "chartSpace",
  "table",
  "pivotCacheDefinition",
  "pivotTableDefinition",
  "pivotCacheRecords",
  "comments",
  "ThreadedComments",
  "personList",
  "formControlPr",
]);
const SKIPPED =
  /^(docProps|customXml|_xmlsignatures)\/|\/(externalLinks|printerSettings)\//i;
/** Parts of an `extLst` that `RowMover` handles. */
const KNOWN_EXT = new Set([
  "conditionalFormattings",
  "dataValidations",
  "sparklineGroups",
]);
/** Attributes of drawings that show a cell: a linked text box, a linked picture. */
const SHOWN = ["textlink", "cellRange"];
const LINKS = ["fmlaLink", "fmlaRange", "fmlaGroup", "fmlaTxbx"];

class ContentCheck {
  private readonly map: RowMap;
  private readonly formulas: FormulaMover;
  private readonly main: TabRef;

  constructor(private readonly book: Book) {
    this.main = book.main;
    this.map = RowMap.still(book.lastRow, book.totals);
    this.formulas = new FormulaMover(
      book.wb.tabs.map((t) => t.title),
      this.main.title,
      this.map,
    );
  }

  run(): void {
    const { wb } = this.book;
    if (wb.pkg.names().some((n) => /^_xmlsignatures\//i.test(n)))
      throw unsupported(WHAT.signature);
    this.book.checkSideNames();
    new RowMover(wb, this.main, this.map).run();
    for (const { title, path } of wb.tabs)
      if (path !== null) {
        this.controls(title, path);
        this.attached(title, path, new Set([path]));
      }
    this.mainFrame(wb.sheet(this.main.path).frame);
    this.otherParts();
  }

  private inJobs(sqref: string): boolean {
    const areas = parseSqref(sqref);
    return areas === null || areas.some((a) => this.map.reaches(a));
  }

  // ---- scenarios and controls ----

  private tied(formula: string | undefined, host: string): void {
    if (formula !== undefined && this.formulas.reads(formula, host))
      throw unsupported(WHAT.control);
  }

  private controls(title: string, path: string): void {
    const { pkg } = this.book.wb;
    const text = pkg.text(path);
    if (/controlPr|dataConsolidate/.test(text))
      for (const el of pkg.xml(path).descendants()) {
        if (el.name === "controlPr")
          for (const name of ["linkedCell", "listFillRange"])
            this.tied(el.attr(name), title);
        if (
          el.name === "dataRef" &&
          el.nsAttr("id") === undefined &&
          this.formulas.isMain(el.attr("sheet")) &&
          this.inJobs(el.attr("ref") ?? "")
        )
          throw unsupported(WHAT.control);
      }
    for (const rel of pkg.rels(path)) {
      if (rel.external || !pkg.has(rel.target)) continue;
      if (rel.kind === "ctrlProp")
        for (const name of LINKS)
          this.tied(pkg.xml(rel.target).attr(name), title);
      if (rel.kind === "vmlDrawing")
        for (const m of pkg
          .text(rel.target)
          .matchAll(/<(?:\w+:)?Fmla(?:Link|Range|Group|Txbx|Pict)>([^<]*)</g))
          this.tied(unescape(m[1] as string), title);
    }
  }

  // ---- what hangs on a tab: a reference without a tab name is to that tab ----

  private attached(title: string, from: string, seen: Set<string>): void {
    const { pkg } = this.book.wb;
    for (const { target, external, place } of pkg.rels(from)) {
      if (place !== undefined) this.shows(place, title);
      if (external || !pkg.has(target) || seen.has(target)) continue;
      seen.add(target);
      if (/\.xml$/i.test(target) && /textlink|cellRange/.test(pkg.text(target)))
        for (const el of pkg.xml(target).descendants())
          for (const name of SHOWN) this.shows(el.attr(name) ?? "", title);
      this.attached(title, target, seen);
    }
  }

  private shows(formula: string, title: string): void {
    if (this.formulas.reads(formula, title)) throw unsupported(WHAT.unknown);
  }

  // ---- the main tab ----

  private mainFrame(frame: El): void {
    for (const block of frame.children) {
      if (block.name === "scenarios") {
        for (const el of block.descendants())
          if (el.name === "inputCells" && this.inJobs(el.attr("r") ?? ""))
            throw unsupported(WHAT.control);
      } else if (block.name === "extLst") {
        for (const ext of block.children)
          for (const el of ext.children)
            if (!KNOWN_EXT.has(el.name)) this.unknown(el);
      } else if (block.name === "AlternateContent") this.unknown(block);
    }
  }

  private unknown(el: El): void {
    for (const d of [el, ...el.descendants()]) {
      const areas = [d.attr("ref"), d.attr("sqref")];
      if (d.name === "sqref") areas.push(d.text);
      for (const a of areas)
        if (a !== undefined && this.inJobs(a)) throw unsupported(WHAT.unknown);
    }
  }

  // ---- parts nobody here knows ----

  private otherParts(): void {
    const { pkg } = this.book.wb;
    for (const name of pkg.names()) {
      if (!/\.xml$/i.test(name) || SKIPPED.test(name)) continue;
      const text = pkg.text(name);
      if (!text.includes("!") || !this.formulas.mentioned(text)) continue;
      const root = pkg.xml(name);
      if (KNOWN_ROOTS.has(root.name)) continue;
      for (const el of [root, ...root.descendants()])
        for (const value of [
          ...el.attrs().values(),
          // Words somebody wrote (`a:t`) are not a reference.
          ...(el.children.length === 0 && el.name !== "t" ? [el.text] : []),
        ])
          if (value.includes("!") && this.formulas.reads(value, null))
            throw unsupported(WHAT.unknown);
    }
  }
}

/** Throws `OoxmlError` `unsupported` with what the file holds; changes nothing. */
export const checkContent = (book: Book): void => new ContentCheck(book).run();
