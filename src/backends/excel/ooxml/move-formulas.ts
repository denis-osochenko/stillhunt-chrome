/** Formulas and attributes that name rows, rewritten for a row plan (excel LLD §6.3, §6.4). */
import { unsupported } from "./error";
import {
  mapRefs,
  references,
  rowsOf,
  type RefToken,
  type Rows,
} from "./formula";
import {
  parseArea,
  parseCell,
  parseSqref,
  printArea,
  printSqref,
  type Area,
} from "./refs";
import { GONE, WHAT, type Gone, type RowPlan, type Span } from "./row-map";
import { setAttr, setText, type Edit, type El } from "./xml";

export { WHAT };

/** `First:Last!`, which holds the tabs between its ends without naming them. No tab name has these characters. */
const ACROSS_TABS = /:[^<:\\/?*[\]]+!/;

/** `OFFSET(` before a reference: it names the place to count from, not the job there. */
const COUNTED_FROM = /(?<![\p{L}\p{N}_.])OFFSET\(\s*$/iu;

/** What a rule's relative references are read from (`sqref`). */
export interface Rule {
  /** Its first row, to which they are relative. */
  top: number;
  /** How far that row moves. */
  delta: number;
  /** One cell per column, or away from the jobs: its references are fixed rows like any other. */
  concrete: boolean;
  /** It holds all jobs, so they stay positions. */
  all: boolean;
}

const lower = (s: string | null | undefined): string => (s ?? "").toLowerCase();

export class FormulaMover {
  private readonly main: string;
  private readonly tabs: string[];

  constructor(
    titles: readonly string[],
    main: string,
    readonly map: RowPlan,
  ) {
    this.tabs = titles.map(lower);
    this.main = lower(main);
  }

  isMain(title: string | null | undefined): boolean {
    return lower(title) === this.main;
  }

  /** Whether a formula in a part's text can point at the main tab. */
  mentioned(text: string): boolean {
    // Quotes and the characters XML escapes have more than one spelling: look closer then.
    return (
      /[&<>'"]/.test(this.main) ||
      text.toLowerCase().includes(this.main) ||
      ACROSS_TABS.test(text)
    );
  }

  /** Whether the reference is to the main tab's jobs; over several tabs with it: refused. */
  private points(ref: RefToken, rows: Rows, host: string | null): boolean {
    if (ref.sheets) {
      const [first, last] = ref.sheets.map((s) =>
        this.tabs.indexOf(lower(s)),
      ) as [number, number];
      const at = this.tabs.indexOf(this.main);
      if (
        at >= Math.min(first, last) &&
        at <= Math.max(first, last) &&
        !this.map.stays(rows)
      )
        throw unsupported(this.map.what.tabs);
      return false;
    }
    return this.isMain(ref.sheet ?? host);
  }

  /** Whether anything the text refers to is a job; the same references are never moved. */
  reads(formula: string, host: string | null): boolean {
    return references(formula).some((ref) => {
      const rows = rowsOf(ref);
      return (
        this.points(ref, rows, host) &&
        this.map.reaches(rows) &&
        !this.map.covers(rows)
      );
    });
  }

  /**
   * The new rows of a reference; null: it stays. A formula is needed to see the start of an
   * `OFFSET`, which must stay on the first job row.
   */
  private span(
    formula: string,
    ref: RefToken,
    rows: Rows,
    host: string | null,
    what: string,
  ): Rows | Gone | null {
    if (this.map.follows) return this.map.mapSpan(rows);
    const anchor =
      rows.top === rows.bottom &&
      (ref.a.rowAbs !== "" || !this.isMain(host)) &&
      COUNTED_FROM.test(formula.slice(0, ref.start));
    if (anchor && this.map.reaches(rows)) {
      if (rows.top > 2) throw unsupported(what);
      return null;
    }
    if (ref.open) {
      if (this.map.touches(rows)) throw unsupported(what);
      return null;
    }
    const next = this.map.mapSpan(rows);
    if (next === null) throw unsupported(what);
    return next;
  }

  /** References follow their jobs, with `$` or without: a cell, a chart, a link. */
  absolute(formula: string, host: string | null, what: string): string {
    return mapRefs(formula, (ref, rows) =>
      this.points(ref, rows, host)
        ? this.span(formula, ref, rows, host, what)
        : null,
    );
  }

  /**
   * A formula of the main tab, of a name or of a table column. Rows with `$` follow their jobs.
   * Those without are positions beside the cell that reads them: in a `rule` they move with it,
   * unless they name another job's row, which only a concrete rule can follow. References to
   * other tabs stay.
   */
  placed(
    formula: string,
    host: string | null,
    what: string,
    rule?: Rule,
  ): string {
    return mapRefs(formula, (ref, rows) => {
      const main = this.points(ref, rows, host);
      const ends = ref.b ? [ref.a, ref.b] : [ref.a];
      const relative = ends.filter((e) => e.rowAbs === "");
      const away = relative.some((e) => e.row !== rule?.top);
      if (rule && relative.length > 0 && !rule.concrete && !rule.all)
        if (!main || away) throw unsupported(what);
      if (!main) return null;
      // A name or a table column: without `$` a row is an offset, which no line changes.
      if (this.map.follows && relative.length > 0) {
        // End by end: the two may cross, and each keeps its own `$`.
        const [a, b = a] = ends.map((e) => {
          if (e.rowAbs === "") return e.row;
          // A range that ends on the deleted row ends above it.
          const last = ends.some((other) => other.row < e.row);
          const less = last && this.map.gone(e.row) ? 1 : 0;
          return this.map.mapRow(e.row) - less;
        }) as [number, number?];
        return [a, b] as const;
      }
      if (relative.length === 0 || (rule?.concrete && away))
        return this.span(formula, ref, rows, host, what);
      if (relative.length < ends.length) {
        // `$B$2:$B2` counts from the first job down: right as long as it starts there.
        const fixed = ends.find((e) => e.rowAbs !== "") as { row: number };
        if (fixed.row > 2 && this.map.isData(fixed.row))
          throw unsupported(what);
      }
      const delta = rule?.delta ?? 0;
      const [a, b = a] = ends.map((e) =>
        e.rowAbs === "" ? e.row + delta : e.row,
      ) as [number, number?];
      return { top: Math.min(a, b), bottom: Math.max(a, b) };
    });
  }

  /** A formula of another tab, read relative to each of `height` cells that stay where they are. */
  reaching(
    formula: string,
    host: string,
    what: string,
    height: number,
  ): string {
    return mapRefs(formula, (ref, rows) => {
      if (!this.points(ref, rows, host)) return null;
      const relative =
        ref.a.rowAbs === "" || (ref.b !== undefined && ref.b.rowAbs === "");
      if (!relative || height === 1)
        return this.span(formula, ref, rows, host, what);
      if (!this.map.stays({ top: rows.top, bottom: rows.bottom + height - 1 }))
        throw unsupported(what);
      return null;
    });
  }
}

/** Edits of single attributes and texts; an edit is made only when something changes. */
export class RowEdits {
  constructor(readonly map: RowPlan) {}

  formulaText(el: El, edits: Edit[], fn: (formula: string) => string): void {
    const before = el.text;
    const after = fn(before);
    if (after !== before) edits.push(setText(el, after));
  }

  formulaAttr(
    el: El,
    name: string,
    edits: Edit[],
    fn: (formula: string) => string,
  ): void {
    const before = el.attr(name);
    if (before === undefined) return;
    const after = fn(before);
    if (after !== before) edits.push(setAttr(el, name, after));
  }

  /** An element whose area is gone goes with it. */
  areaAttr(
    el: El,
    name: string,
    edits: Edit[],
    fn: (a: Area) => Span | Gone | null,
    what: string = this.map.what.table,
  ): void {
    const text = el.attr(name);
    if (text === undefined) return;
    const area = parseArea(text);
    if (area === null) throw unsupported(this.map.what.unknown);
    const next = fn(area);
    if (next === null) throw unsupported(what);
    if (next === GONE) edits.push(removal(el));
    else if (next.top !== area.top || next.bottom !== area.bottom)
      edits.push(setAttr(el, name, printArea({ ...area, ...next })));
  }

  cellAttr(el: El, name: string, edits: Edit[]): void {
    const at = parseCell(el.attr(name) ?? "");
    if (at === null) return;
    if (this.map.gone(at.row)) {
      edits.push(removal(el));
      return;
    }
    const row = this.map.mapRow(at.row);
    if (row !== at.row)
      edits.push(
        setAttr(
          el,
          name,
          printArea({ top: row, bottom: row, left: at.col, right: at.col }),
        ),
      );
  }

  /** A filter, table or sort with everything of it that names its rows. */
  list(el: El, edits: Edit[], stretch: boolean, header = true): void {
    const whole: Edit[] = [];
    this.listArea(el, whole, stretch, header);
    // A list that goes takes what is inside along.
    if (whole.some((e) => e.text === "" && e.start === el.start)) {
      edits.push(...whole);
      return;
    }
    edits.push(...whole);
    const gone: El[] = [];
    for (const d of el.descendants()) {
      if (!LISTS.has(d.name)) continue;
      if (gone.some((g) => d.start >= g.start && d.end <= g.end)) continue;
      const own: Edit[] = [];
      this.listArea(d, own, stretch, header);
      if (own.some((e) => e.text === "" && e.start === d.start)) gone.push(d);
      edits.push(...own);
    }
  }

  private listArea(
    el: El,
    edits: Edit[],
    stretch: boolean,
    header: boolean,
  ): void {
    this.areaAttr(el, "ref", edits, (a) =>
      !header || el.name === "sortState" || el.name === "sortCondition"
        ? this.map.mapSorted(a, stretch)
        : this.map.mapList(a, stretch),
    );
  }

  /** Writes the areas at their new rows; how far their top left cell moved. */
  moveSqref(
    text: string,
    write: (text: string) => void,
    drop: () => void,
  ): number {
    const areas = parseSqref(text);
    if (areas === null) throw unsupported(this.map.what.unknown);
    const before = this.map.asIs(areas);
    const after = this.map.mapAreas(areas);
    if (printSqref(before) === printSqref(after)) return 0;
    if (after.length === 0) {
      drop();
      return 0;
    }
    write(printSqref(after));
    const top = (list: Area[]): number => Math.min(...list.map((a) => a.top));
    return top(after) - top(before);
  }
}

const LISTS = new Set(["autoFilter", "sortState", "sortCondition"]);

/** The edit that takes an element out. */
export const removal = (el: El): Edit => ({
  start: el.start,
  end: el.end,
  text: "",
});
