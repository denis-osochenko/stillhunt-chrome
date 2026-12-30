/** Formulas that point at jobs, rewritten for their new rows (excel LLD §6.3). */
import { unsupported } from "./error";
import {
  mapRefs,
  references,
  rowsOf,
  shiftRefs,
  type RefToken,
  type Rows,
} from "./formula";
import type { RowMap } from "./row-map";

/** What a file holds when it is refused (excel LLD §7): it completes "contains …". */
export const WHAT = {
  formula: "a formula that covers only some of the jobs",
  chart: "a chart that covers only some of the jobs",
  table: "a table that covers only some of the jobs",
  merge: "cells merged across several jobs",
  fill: "a formula that fills several jobs",
  tabs: "a formula across several tabs",
  totals: "a table with a totals row",
  control: "a scenario or form control tied to a job",
  signature: "a digital signature",
  unknown: "content that points at the jobs in a way it doesn't know",
} as const;

/** `First:Last!`, which holds the tabs between its ends without naming them. No tab name has these characters. */
const ACROSS_TABS = /:[^<:\\/?*[\]]+!/;

const lower = (s: string | null | undefined): string => (s ?? "").toLowerCase();

export class FormulaMover {
  private readonly main: string;
  private readonly tabs: string[];

  constructor(
    titles: readonly string[],
    main: string,
    readonly map: RowMap,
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
        throw unsupported(WHAT.tabs);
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

  private span(ref: RefToken, rows: Rows, what: string): Rows | null {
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
      this.points(ref, rows, host) ? this.span(ref, rows, what) : null,
    );
  }

  /**
   * A formula read relative to a cell of the main tab, or of a name: rows with `$` follow their
   * jobs; the others keep their distance to the cell, which moved by `delta`.
   */
  placed(
    formula: string,
    host: string | null,
    what: string,
    delta: number,
  ): string {
    const mapped = mapRefs(formula, (ref, rows) => {
      if (!this.points(ref, rows, host)) return null;
      const fixed = [ref.a, ...(ref.b ? [ref.b] : [])].filter(
        (e) => e.rowAbs !== "",
      );
      if (fixed.length === 0) return null;
      if (ref.b === undefined || fixed.length === 2)
        return this.span(ref, rows, what);
      // `$B$2:$B2` counts from the first job down: right as long as it starts there.
      const row = (fixed[0] as { row: number }).row;
      if (row > 2 && this.map.isData(row)) throw unsupported(what);
      return null;
    });
    return shiftRefs(mapped, delta, 0);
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
      if (!relative || height === 1) return this.span(ref, rows, what);
      if (!this.map.stays({ top: rows.top, bottom: rows.bottom + height - 1 }))
        throw unsupported(what);
      return null;
    });
  }
}
