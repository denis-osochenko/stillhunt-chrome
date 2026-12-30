/** Keeps every reference to the job rows right when they move: formulas, named ranges, charts and pivot tables. */
import { fold } from "@/tracker/keys";
import { cannotKeep } from "./ooxml/errors";
import {
  formatRange,
  mapFormula,
  MAX_ROW,
  parseRange,
  type FormulaRef,
} from "./ooxml/refs";
import type { Sheet } from "./ooxml/sheet";
import type { XmlElement } from "./ooxml/xml";
import type { RowMove, Rows } from "./row-move";
import type { Workbook } from "./workbook";

const SOME_ROWS = "only some of the job rows";
/** Names that describe the page, not jobs: one that covers some rows stays as it is. */
const PAGE_NAMES = /^_xlnm\.(?:print_area|print_titles|_filterdatabase)$/i;

export class RefMover {
  private readonly main: string;

  constructor(
    private readonly wb: Workbook,
    main: Sheet,
    readonly move: RowMove,
  ) {
    this.main = fold(main.name);
  }

  isMain(sheet: string | null): boolean {
    return sheet !== null && fold(sheet) === this.main;
  }

  /** Whether the reference, written on tab `host`, points at the main tab. */
  private points(ref: FormulaRef, host: string | null): boolean {
    if (ref.lastSheet === undefined) return this.isMain(ref.sheet ?? host);
    const at = (name: string | null | undefined): number =>
      this.wb.sheetNames.findIndex((n) => fold(n) === fold(name));
    const main = this.wb.sheetNames.findIndex((n) => fold(n) === this.main);
    const ends = [at(ref.sheet), at(ref.lastSheet)];
    return Math.min(...ends) <= main && main <= Math.max(...ends);
  }

  /** `formula` with its rows moved; `what` names the thing that holds it if it can't be. */
  formula(formula: string, host: string | null, what: string): string {
    return mapFormula(formula, (ref) =>
      this.points(ref, host) ? this.rows(ref, what) : null,
    );
  }

  /** The new rows of a reference to the main tab, null to leave it as it is. */
  private rows(ref: FormulaRef, what: string): Rows | null {
    const hits = this.move.hits(ref.r1, ref.r2);
    // `OFFSET($A$2,…)` and `$A$2:INDEX(…)` start at the first job row, whichever job stands there.
    if ((ref.openEnded || ref.isOffset) && ref.abs1 && ref.r1 === 2 && hits)
      return null;
    if (hits && ref.openEnded) throw cannotKeep(what);
    if (ref.lastSheet !== undefined) {
      // The same rows of several tabs: they can only stay, so no job may ever cross their edge.
      if (ref.r2 >= 2 && !(ref.r1 <= 2 && ref.r2 >= MAX_ROW))
        throw cannotKeep(what);
      return null;
    }
    // `A2:H2` is one job; `A2:A2` is a list with one job in it.
    const isRange = ref.isRange && (ref.r1 !== ref.r2 || ref.c1 === ref.c2);
    const rows = this.move.range(ref.r1, ref.r2, isRange);
    if (rows === null) throw cannotKeep(what);
    return rows;
  }

  /**
   * The formula of a rule (a format or a dropdown) whose area starts `down`
   * rows further than before: relative rows keep their distance, absolute
   * ones follow their jobs.
   */
  ruleFormula(
    formula: string,
    host: string,
    down: number,
    what: string,
  ): string {
    return mapFormula(formula, (ref) => {
      const main = this.points(ref, host);
      if (ref.abs1 && ref.abs2) return main ? this.rows(ref, what) : null;
      if (main && !this.isMain(host) && this.move.hits(1, ref.r2))
        throw cannotKeep(what); // each row of another tab follows one job row
      return {
        r1: ref.abs1 ? ref.r1 : ref.r1 + down,
        r2: ref.abs2 ? ref.r2 : ref.r2 + down,
      };
    });
  }

  /** Text elements that hold one formula each; returns whether any changed. */
  private texts(els: Iterable<XmlElement>, what: string): boolean {
    let changed = false;
    for (const el of els) {
      const before = el.text();
      const after = this.formula(before, null, what);
      if (after === before) continue;
      el.setText(after);
      changed = true;
    }
    return changed;
  }

  all(): void {
    this.cells();
    this.definedNames();
    this.charts();
    this.pivots();
  }

  private cells(): void {
    const what = `a formula that uses ${SOME_ROWS}`;
    for (const sheet of this.wb.sheets) {
      const cells = sheet.formulas();
      const texts = cells.map((c) => this.formula(c.text, sheet.name, what));
      // One changed formula may be the source of shared ones: then all are written out.
      // So are those of moved cells, which count from the place of their source.
      const moves = this.isMain(sheet.name) && !this.move.isNone;
      if (!moves && cells.every((c, i) => c.text === texts[i])) continue;
      cells.forEach((c, i) => {
        const text = texts[i] as string;
        if (text !== c.text || c.el.get("t") === "shared")
          sheet.setFormula(c, text);
      });
    }
  }

  private definedNames(): void {
    for (const { name, el } of this.wb.names()) {
      const before = el.text();
      let after = before;
      const what = `a named range that covers ${SOME_ROWS}`;
      try {
        after = mapFormula(before, (ref) => {
          if (!this.points(ref, null)) return null;
          if (!(ref.abs1 && ref.abs2) && this.move.hits(ref.r1, ref.r2))
            throw cannotKeep("a named range that moves with the cell using it");
          return this.rows(ref, what);
        });
      } catch (e) {
        if (PAGE_NAMES.test(name)) continue;
        throw e;
      }
      if (after === before) continue;
      el.setText(after);
      this.wb.touch();
    }
  }

  private charts(): void {
    for (const part of this.wb.pkg.names()) {
      const isChart = /\/charts\/[^/]*\.xml$/.test(part);
      const isDrawing = /\/drawings\/[^/]*\.xml$/.test(part);
      const isControl = /\/ctrlprops\/[^/]*\.xml$/.test(part);
      if (!isChart && !isDrawing && !isControl) continue;
      const root = this.wb.pkg.find(part);
      if (root === undefined) continue;
      let changed = false;
      if (isChart) {
        const what = `a chart that shows ${SOME_ROWS}`;
        changed = this.texts(root.descendants("f"), what);
        changed = this.texts(root.descendants("sqref"), what) || changed;
      }
      const linked = `a shape linked to ${SOME_ROWS}`;
      for (const sp of root.descendants("sp"))
        changed = this.attr(sp, "textlink", linked) || changed;
      if (isControl)
        for (const name of root.attrNames().filter((n) => /^fmla/.test(n)))
          changed = this.attr(root, name, linked) || changed;
      if (changed) this.wb.pkg.touch(part);
    }
  }

  private attr(el: XmlElement, name: string, what: string): boolean {
    const before = el.get(name) ?? "";
    const after = this.formula(before, null, what);
    if (after === before) return false;
    el.set(name, after);
    return true;
  }

  private pivots(): void {
    for (const part of this.wb.pkg.names()) {
      if (!/pivotcachedefinition[^/]*\.xml$/.test(part)) continue;
      const source = this.wb.pkg
        .find(part)
        ?.first("cacheSource")
        ?.first("worksheetSource");
      const range = parseRange(source?.get("ref") ?? "");
      if (
        source === undefined ||
        range === null ||
        !this.isMain(source.get("sheet") ?? null)
      )
        continue;
      const rows = this.move.range(range.r1, range.r2);
      if (rows === null)
        throw cannotKeep(`a pivot table that uses ${SOME_ROWS}`);
      const next = formatRange({ ...range, ...rows });
      if (next === formatRange(range)) continue;
      source.set("ref", next);
      this.wb.pkg.touch(part);
    }
  }
}
