/** Rewrites one reference, formula, area or link for a RowMove; `references.ts` finds them in the workbook. */
import { fold } from "@/tracker/keys";
import { cannotKeep } from "./problems";
import {
  MAX_ROW,
  mapRefs,
  parseBounds,
  parseSqref,
  sqrefText,
  wrap,
  type Area,
  type Bounds,
  type Corner,
  type FormulaRef,
} from "./refs";
import type { RowMove } from "./row-move";
import type { XmlElement } from "./xml";

const SOME = "that covers only some of the jobs";

export class ReferenceMover {
  constructor(
    private readonly main: string,
    private readonly move: RowMove,
    /** The titles of all tabs in order. */
    private readonly tabs: readonly string[],
  ) {}

  /** `Jan:Mar!D4` is about every tab from one to the other; a row cannot move in one of them only. */
  private checkSpan(ref: FormulaRef, what: string): void {
    if (!ref.spans || ref.kind === "columns" || (ref.to ?? ref.from).row < 2)
      return;
    const at = (title: string): number =>
      this.tabs.findIndex((t) => fold(t) === fold(title));
    const ends = (ref.sheet ?? "").split(":").map(at);
    if (ends.includes(-1)) return; // names a tab that is gone
    const main = at(this.main);
    if (main >= Math.min(...ends) && main <= Math.max(...ends))
      throw cannotKeep(`${what} over several tabs`);
  }

  private pointsAtMain(ref: FormulaRef, onMain: boolean): boolean {
    return ref.sheet === undefined
      ? onMain
      : fold(ref.sheet) === fold(this.main);
  }

  /** `own`: the row on the tracker tab the formula belongs to. */
  private moved(ref: FormulaRef, what: string, own?: number): Area {
    const rows = ref.kind !== "columns" && (ref.to ?? ref.from).row > 1;
    if (rows && ref.open) throw cannotKeep(`${what} with a computed range`);
    const { row, rowAbs } = ref.from;
    // OFFSET counts places from its cell: the first row stays the top of the list, whichever job is there.
    if (ref.anchor && row > 1 && (rowAbs || row !== own)) {
      if (row === 2) return ref;
      if (row <= this.move.last)
        throw cannotKeep(`${what} with OFFSET from one of the jobs`);
    }
    return this.move.area(ref, `${what} ${SOME}`);
  }

  /** A formula in a cell, a chart or a name: its references follow the jobs. */
  formula(text: string, onMain: boolean, what: string, own?: number): string {
    return mapRefs(text, (ref) => {
      this.checkSpan(ref, what);
      return this.pointsAtMain(ref, onMain) ? this.moved(ref, what, own) : ref;
    });
  }

  /** A formula of a rule (format, dropdown): relative rows count from the rule's first cell, which moved by `delta`. */
  private ruleFormula(
    text: string,
    delta: number,
    what: string,
    onMain = true,
  ): string {
    const shift = (c: Corner): Corner =>
      c.rowAbs ? c : { ...c, row: wrap(c.row + delta, MAX_ROW) };
    return mapRefs(text, (ref) => {
      this.checkSpan(ref, what);
      const { from, to } = ref;
      if (from.rowAbs && (to === undefined || to.rowAbs))
        return this.pointsAtMain(ref, onMain) ? this.moved(ref, what) : ref;
      if (delta === 0) return ref;
      return {
        kind: ref.kind,
        from: shift(from),
        ...(to ? { to: shift(to) } : {}),
      };
    });
  }

  /** A named range or a table's column formula: only fixed rows follow the jobs. */
  fixedRows(el: XmlElement, onMain: boolean, what: string): boolean {
    return this.put(el, this.ruleFormula(el.text(), 0, what, onMain));
  }

  /** A name whose area is a place on the page, like the filter: it only grows. */
  placeName(el: XmlElement): boolean {
    const grow = (c: Corner): Corner => ({ ...c, row: this.grown(c.row) });
    return this.put(
      el,
      mapRefs(el.text(), (ref) =>
        ref.kind !== "columns" && ref.to && this.pointsAtMain(ref, false)
          ? { ...ref, to: grow(ref.to) }
          : ref,
      ),
    );
  }

  /** A rule on another tab. One that walks down the jobs row by row cannot follow them. */
  foreignRule(el: XmlElement, what: string): boolean {
    mapRefs(el.text(), (ref) => {
      if (
        this.pointsAtMain(ref, false) &&
        !(ref.from.rowAbs && (ref.to?.rowAbs ?? true))
      )
        throw cannotKeep(`${what} on another tab that follows the jobs`);
      return ref;
    });
    return this.setFormula(el, false, what);
  }

  setFormula(
    el: XmlElement,
    onMain: boolean,
    what: string,
    own?: number,
  ): boolean {
    return this.put(el, this.formula(el.text(), onMain, what, own));
  }

  private put(el: XmlElement, after: string): boolean {
    const before = el.text();
    if (after === before) return false;
    el.setText(after);
    return true;
  }

  /** The areas after the move, and how a formula that belongs to them follows. */
  private areas(sqref: string): {
    text: string;
    follow: (formula: string, what: string) => string;
  } {
    const before = parseSqref(sqref);
    const after = this.move.areas(before);
    const top = (list: Bounds[]): number => Math.min(...list.map((b) => b.top));
    const delta = before.length === 0 ? 0 : top(after) - top(before);
    const own = before[0]?.top;
    // In a rule for one row every reference names one cell, as in a cell's formula.
    const oneRow = before.every((b) => b.top === own && b.bottom === own);
    return {
      text: before.length === 0 ? sqref : sqrefText(after),
      follow: (formula, what) =>
        oneRow && own !== undefined
          ? this.formula(formula, true, what, own)
          : this.ruleFormula(formula, delta, what),
    };
  }

  /** A rule of the tracker tab with its area in an attribute. */
  rule(el: XmlElement, formulas: XmlElement[], what: string): void {
    const { text, follow } = this.areas(el.get("sqref") ?? "");
    el.set("sqref", text);
    for (const f of formulas) f.setText(follow(f.text(), what));
    for (const v of el.descendants())
      if (v.local === "cfvo" && v.get("type") === "formula")
        v.set("val", follow(v.get("val") ?? "", what));
  }

  /** The newer rules in the extension list: the area is an element beside the formulas. */
  extensions(list: XmlElement): void {
    const visit = (el: XmlElement): void => {
      const sqref = el.child("sqref");
      for (const c of el.elements()) if (c.local !== "sqref") visit(c);
      if (sqref === undefined) return;
      const { text, follow } = this.areas(sqref.text());
      sqref.setText(text);
      for (const f of el.descendants())
        if (f.local === "f")
          if (el.local === "sparkline")
            this.setFormula(f, true, "a small chart");
          else f.setText(follow(f.text(), "a rule"));
    };
    visit(list);
  }

  /** A `ref`-like attribute of single cells or one row: it goes where its row goes. */
  attribute(el: XmlElement, name: string): void {
    const b = parseBounds(el.get(name) ?? "");
    if (b !== null) el.set(name, sqrefText(this.move.areas([b])));
  }

  /** The last row of an area that takes in a new job. */
  private grown(bottom: number): number {
    return bottom > 1 && bottom < MAX_ROW ? bottom + this.move.shift : bottom;
  }

  /** Filter and sort areas belong to the table's place, not to the jobs in it: they only grow. */
  frame(el: XmlElement): void {
    const b = parseBounds(el.get("ref") ?? "");
    if (b !== null)
      el.set("ref", sqrefText([{ ...b, bottom: this.grown(b.bottom) }]));
    for (const c of el.elements())
      if (c.local === "sortState" || c.local === "sortCondition") this.frame(c);
  }

  /** The `location` of a link inside the workbook. */
  location(el: XmlElement, onMain: boolean): boolean {
    const before = el.get("location");
    // With a relation it is the part of a web address after the "#".
    if (before === undefined || el.getLocal("id") !== undefined) return false;
    const mark = before.startsWith("#") ? "#" : "";
    const after =
      mark + this.formula(before.slice(mark.length), onMain, "a link");
    if (after === before) return false;
    el.set("location", after);
    return true;
  }

  /** A link into the workbook stored as a relation (`#Tracker!A4`), as LibreOffice writes them. */
  target(rel: XmlElement, onMain: boolean): boolean {
    const before = rel.get("Target") ?? "";
    if (!before.startsWith("#")) return false;
    let place = before.slice(1);
    try {
      place = decodeURIComponent(place);
    } catch {
      // Not encoded: a plain "%" in the tab's name.
    }
    const after = this.formula(place, onMain, "a link");
    if (after === place) return false;
    rel.set(
      "Target",
      "#" + (before === "#" + place ? after : encodeURI(after)),
    );
    return true;
  }

  /** Links: one that covers several jobs is split when they part. */
  links(list: XmlElement): void {
    list.children = list.children.flatMap((c): (XmlElement | string)[] => {
      if (typeof c === "string") return [c];
      const b = parseBounds(c.get("ref") ?? "");
      if (b === null) return [c];
      return this.move.areas([b]).map((area) => {
        const link = c.clone();
        link.set("ref", sqrefText([area]));
        this.location(link, true);
        return link;
      });
    });
  }

  span(b: Bounds, what: string): Bounds {
    const rows = this.move.span(b.top, b.bottom);
    if (rows === null) throw cannotKeep(`${what} ${SOME}`);
    return { ...b, top: rows[0], bottom: rows[1] };
  }

  row(row: number): number {
    return this.move.row(row);
  }
}
