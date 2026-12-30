/** References to the tab that nobody rewrites (excel LLD §7). */
import { unsupported } from "../error";
import { FormulaMover } from "../move-formulas";
import { parseSqref } from "../refs";
import type { RowPlan } from "../row-map";
import type { Workbook } from "../workbook";
import { unescape, type El } from "../xml";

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

/** Content nobody here rewrites that points at rows of the tab which change. */
class Strays {
  private readonly formulas: FormulaMover;

  constructor(
    private readonly wb: Workbook,
    private readonly main: { title: string; path: string },
    private readonly map: RowPlan,
  ) {
    this.formulas = new FormulaMover(
      wb.tabs.map((t) => t.title),
      main.title,
      map,
    );
  }

  run(): void {
    const { wb } = this;
    for (const { title, path } of wb.tabs)
      if (path !== null) {
        this.controls(title, path);
        this.attached(title, path, new Set([path]));
      }
    this.mainFrame(wb.sheet(this.main.path).frame);
    this.otherParts();
  }

  private atRows(sqref: string): boolean {
    const areas = parseSqref(sqref);
    return areas === null || areas.some((a) => this.map.reaches(a));
  }

  // ---- scenarios and controls ----

  private tied(formula: string | undefined, host: string): void {
    if (formula !== undefined && this.formulas.reads(formula, host))
      throw unsupported(this.map.what.control);
  }

  private controls(title: string, path: string): void {
    const { pkg } = this.wb;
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
          this.atRows(el.attr("ref") ?? "")
        )
          throw unsupported(this.map.what.control);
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
    const { pkg } = this.wb;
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
    if (this.formulas.reads(formula, title))
      throw unsupported(this.map.what.unknown);
  }

  // ---- the main tab ----

  private mainFrame(frame: El): void {
    for (const block of frame.children) {
      if (block.name === "scenarios") {
        for (const el of block.descendants())
          if (el.name === "inputCells" && this.atRows(el.attr("r") ?? ""))
            throw unsupported(this.map.what.control);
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
        if (a !== undefined && this.atRows(a))
          throw unsupported(this.map.what.unknown);
    }
  }

  // ---- parts nobody here knows ----

  private otherParts(): void {
    const { pkg } = this.wb;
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
            throw unsupported(this.map.what.unknown);
    }
  }
}

/** Throws `OoxmlError` `unsupported` for references that `RowMover` does not know; changes nothing. */
export const checkStrays = (
  wb: Workbook,
  tab: { title: string; path: string },
  map: RowPlan,
): void => new Strays(wb, tab, map).run();
