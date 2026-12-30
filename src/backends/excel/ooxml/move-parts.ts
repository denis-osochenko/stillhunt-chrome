/**
 * Applies a row map to every place that points at a job (excel LLD §6.3). With a map that moves
 * nothing it changes nothing and finds out what could not be kept.
 */
import { unsupported } from "./error";
import { FormulaMover, WHAT } from "./move-formulas";
import { RowEdits } from "./move-edits";
import { SheetMover } from "./move-sheet";
import { parseArea } from "./refs";
import type { RowMap } from "./row-map";
import type { Workbook } from "./workbook";
import { splice, type Edit, type El } from "./xml";

const FILTER_NAME = "_xlnm._filterdatabase";

export class RowMover {
  private readonly formulas: FormulaMover;
  private readonly edits: RowEdits;

  constructor(
    private readonly wb: Workbook,
    private readonly main: { title: string; path: string },
    private readonly map: RowMap,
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
      this.wb.sheet(this.main.path).moveRows((r) => this.map.mapRow(r));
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
          if (
            Number(root.attr("totalsRowCount") ?? 0) > 0 &&
            area &&
            area.bottom >= 2
          )
            throw unsupported(WHAT.totals);
          this.edits.list(root, edits, false);
        }
        for (const el of root.descendants())
          if (/^(calculatedColumn|totalsRow)Formula$/.test(el.name))
            this.edits.formulaText(el, edits, (f) =>
              this.formulas.placed(f, host, WHAT.formula, 0),
            );
      });
    if (!isMain) return;
    for (const path of this.targets(sheet, "pivotTable"))
      this.editPart(path, (root, edits) => {
        const location = root.child("location");
        if (location)
          this.edits.areaAttr(location, "ref", edits, (a) =>
            this.map.reaches(a) ? null : this.map.mapSpan(a),
          );
      });
  }

  private moveNames(): void {
    this.editPart(this.wb.path, (root, edits) => {
      for (const el of root.child("definedNames")?.children ?? []) {
        const name = (el.attr("name") ?? "").toLowerCase();
        this.edits.formulaText(el, edits, (f) => {
          if (name === FILTER_NAME) return this.filterName(f);
          const what = name.startsWith("_xlchart") ? WHAT.chart : WHAT.formula;
          return this.formulas.placed(f, null, what, 0);
        });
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
    if (next === null) throw unsupported(WHAT.table);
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
              this.formulas.absolute(f, null, WHAT.chart),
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
            this.edits.areaAttr(el, "ref", edits, (a) =>
              this.map.mapList(a, false),
            );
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

  /** Notes in VML, which need not be well-formed XML: rows count from 0, the box goes along. */
  private noteShapes(text: string): string {
    return text.replace(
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
