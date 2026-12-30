/**
 * Applies a row map to every place that points at a job (excel LLD §6.3). With a map that moves
 * nothing it changes nothing and finds out what could not be kept.
 */
import { unsupported } from "./error";
import { followRows, LineMap } from "./line-map";
import { FormulaMover, removal, RowEdits } from "./move-formulas";
import { SheetMover } from "./move-sheet";
import { parseArea, parseSqref } from "./refs";
import { GONE, type RowPlan } from "./row-map";
import type { Workbook } from "./workbook";
import { splice, unescape, type Edit, type El } from "./xml";

const FILTER_NAME = "_xlnm._filterdatabase";

export class RowMover {
  private readonly formulas: FormulaMover;
  private readonly edits: RowEdits;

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
    this.edits = new RowEdits(map);
  }

  run(): void {
    const sheets = new SheetMover(this.formulas, this.edits);
    for (const { title, path } of this.wb.tabs) {
      if (path === null) continue;
      const isMain = path === this.main.path;
      if (isMain || this.formulas.mentioned(this.wb.pkg.text(path))) {
        sheets.run(this.wb.sheet(path), title, isMain);
      }
      this.moveTables(path, title, isMain);
    }
    this.moveNames();
    this.moveCharts();
    this.movePivots();
    this.moveComments();
    if (this.map.moves)
      this.wb
        .sheet(this.main.path)
        .moveRows((r) => (this.map.gone(r) ? null : this.map.mapRow(r)));
  }

  // ---- other parts ----

  private editPart(
    path: string,
    edit: (root: El, edits: Edit[]) => void,
  ): void {
    const { pkg } = this.wb;
    const root = pkg.xml(path);
    const edits: Edit[] = [];
    edit(root, edits);
    if (edits.length > 0) pkg.setText(path, splice(root.src, edits));
  }

  private targets(from: string, kind: string): string[] {
    const { pkg } = this.wb;
    return pkg
      .rels(from)
      .filter((r) => r.kind === kind && !r.external && pkg.has(r.target))
      .map((r) => r.target);
  }

  private moveTables(sheet: string, host: string, isMain: boolean): void {
    for (const path of this.targets(sheet, "table"))
      this.editPart(path, (root, edits) => {
        if (isMain) {
          const area = parseArea(root.attr("ref") ?? "");
          if (area)
            this.map.table(
              area,
              Number(root.attr("headerRowCount") ?? 1),
              Number(root.attr("totalsRowCount") ?? 0),
            );
          this.edits.list(root, edits, false);
        }
        this.columnFormulas(root, edits, host, isMain);
      });
    if (!isMain) return;
    for (const path of this.targets(sheet, "pivotTable"))
      this.editPart(path, (root, edits) => {
        const location = root.child("location");
        if (location)
          this.edits.areaAttr(location, "ref", edits, (a) => this.map.rigid(a));
      });
  }

  /** The formulas of a table's columns, written as its first row of data reads them. */
  private columnFormulas(
    root: El,
    edits: Edit[],
    host: string,
    isMain: boolean,
  ): void {
    const area = parseArea(root.attr("ref") ?? "");
    for (const el of root.descendants()) {
      if (!/^(calculatedColumn|totalsRow)Formula$/.test(el.name)) continue;
      this.edits.formulaText(el, edits, (f) => {
        const map = this.map;
        if (!(map instanceof LineMap) || area === null)
          return this.formulas.placed(f, host, map.what.formula);
        const totals = el.name === "totalsRowFormula";
        const rows = {
          ...area,
          top: totals
            ? area.bottom
            : area.top + Number(root.attr("headerRowCount") ?? 1),
          bottom: totals
            ? area.bottom
            : area.bottom - Number(root.attr("totalsRowCount") ?? 0),
        };
        // The table keeps one formula for a column: the one most of its cells read.
        const blocks = followRows(
          map,
          this.formulas,
          { title: host, own: isMain },
          [rows],
          [f],
        );
        const size = (b: (typeof blocks)[number]): number =>
          b.areas.reduce((n, a) => n + a.bottom - a.top + 1, 0);
        return blocks.sort((a, b) => size(b) - size(a))[0]?.formulas[0] ?? f;
      });
    }
  }

  private moveNames(): void {
    this.editPart(this.wb.path, (root, edits) => {
      for (const el of root.child("definedNames")?.children ?? []) {
        const name = (el.attr("name") ?? "").toLowerCase();
        if (name === FILTER_NAME) {
          const next = this.filterName(el.text);
          if (next === GONE) edits.push(removal(el));
          else this.edits.formulaText(el, edits, () => next);
          continue;
        }
        const { what } = this.map;
        this.edits.formulaText(el, edits, (f) =>
          this.formulas.placed(
            f,
            null,
            name.startsWith("_xlchart") ? what.chart : what.formula,
          ),
        );
      }
    });
  }

  /** The hidden name of the filter reads like the filter itself. */
  private filterName(formula: string): string {
    const cut = formula.lastIndexOf("!") + 1;
    const tab = formula.slice(0, Math.max(0, cut - 1)).replace(/^'|'$/g, "");
    const area = parseArea(formula.slice(cut));
    if (area === null || !this.formulas.isMain(tab.replaceAll("''", "'")))
      return formula;
    const next = this.map.mapList(area, true);
    if (next === null) throw unsupported(this.map.what.table);
    if (next === GONE) return GONE;
    const [from = "", to = from] = formula.slice(cut).split(":");
    const row = (end: string, n: number): string => end.replace(/\d+$/, `${n}`);
    return `${formula.slice(0, cut)}${row(from, next.top)}:${row(to, next.bottom)}`;
  }

  /** Every part of a kind, wherever it hangs, that can name the main tab. */
  private partsWith(root: string): string[] {
    const { pkg } = this.wb;
    return pkg.names().filter((name) => {
      if (!/\.xml$/i.test(name)) return false;
      const text = pkg.text(name);
      return (
        text.includes(root) &&
        this.formulas.mentioned(text) &&
        pkg.xml(name).name === root
      );
    });
  }

  private moveCharts(): void {
    for (const path of this.partsWith("chartSpace"))
      this.editPart(path, (root, edits) => {
        // `c15:sqref`: the full ranges of a chart with filtered series or categories.
        for (const el of root.descendants())
          if (el.name === "f" || el.name === "sqref")
            this.edits.formulaText(el, edits, (f) =>
              this.formulas.absolute(f, null, this.map.what.chart),
            );
      });
  }

  private movePivots(): void {
    for (const path of this.partsWith("pivotCacheDefinition"))
      this.editPart(path, (root, edits) => {
        for (const el of root.descendants())
          if (
            (el.name === "worksheetSource" || el.name === "rangeSet") &&
            this.formulas.isMain(el.attr("sheet")) &&
            el.nsAttr("id") === undefined
          )
            this.edits.areaAttr(el, "ref", edits, (a) => {
              const next = this.map.mapList(a, false);
              // A pivot table without its source's header is broken.
              return next === GONE ? null : next;
            });
      });
  }

  private moveComments(): void {
    if (!this.map.moves) return;
    const from = this.main.path;
    for (const kind of ["comments", "threadedComment"])
      for (const path of this.targets(from, kind))
        this.editPart(path, (root, edits) => {
          for (const el of root.descendants())
            if (/^(threadedC|c)omment$/.test(el.name))
              this.edits.cellAttr(el, "ref", edits);
        });
    for (const path of this.targets(from, "vmlDrawing"))
      this.wb.pkg.setText(path, this.noteShapes(this.wb.pkg.text(path)));
  }

  /** The shapes of notes on a deleted row. */
  private withoutGoneNotes(text: string): string {
    return text.replace(
      /<(\w+:)?shape\b(?:[^>]*[^>/])?>[\s\S]*?<\/\1?shape>/g,
      (shape) => {
        if (!/ObjectType\s*=\s*["']Note["']/.test(shape)) return shape;
        const m = /<(?:\w+:)?Row>\s*(\d+)\s*</.exec(shape);
        return m && this.map.gone(Number(m[1]) + 1) ? "" : shape;
      },
    );
  }

  /** Notes in VML, which need not be well-formed XML: rows count from 0, the box goes along. */
  private noteShapes(text: string): string {
    return this.withoutGoneNotes(text).replace(
      /<(\w+:)?ClientData\b[^>]*ObjectType\s*=\s*["']Note["'][^>]*>[\s\S]*?<\/\1?ClientData>/g,
      (block) => {
        const m = /<((?:\w+:)?Row)>\s*(\d+)\s*<\//.exec(block);
        if (m === null) return block;
        const old = Number(m[2]);
        const delta = this.map.mapRow(old + 1) - 1 - old;
        if (delta === 0) return block;
        return block
          .replace(m[0], `<${m[1]}>${old + delta}</`)
          .replace(
            /(<(?:\w+:)?Anchor>)([\d\s,-]+)(<\/)/,
            (all, open: string, list: string, close: string) => {
              const n = list.split(",").map((s) => Number(s));
              if (n.length !== 8) return all;
              for (const i of [2, 6])
                n[i] = Math.max(0, (n[i] as number) + delta);
              return `${open}${n.join(", ")}${close}`;
            },
          );
      },
    );
  }
}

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
