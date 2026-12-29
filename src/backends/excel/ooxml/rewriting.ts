/**
 * What becomes of one formula or range when rows of the tracker tab move
 * (excel LLD §4, Rows). A `dry` pass computes all of it and writes nothing;
 * checkKept and moveRows share it, so they refuse the same things.
 */
import { fileProblem } from "@/errors";
import { tokenize, type RefToken } from "./formula-tokens";
import {
  formatRange,
  MAX_ROW,
  moveSqref,
  parseRange,
  rewriteFormula,
  rewriteRuleFormula,
  type CellRange,
  type RowMove,
} from "./refs";
import { attr, setAttr, setText, textOf, type XmlElement } from "./xml";
import type { Workbook } from "./workbook";

export const SOME_JOBS = "references to only some of the jobs";

export const sameName = (a: string, b: string) =>
  a.toLowerCase() === b.toLowerCase();

export function unkept(what: string): never {
  throw fileProblem("unkept", what);
}

/** Whether a range is kept when its rows move, and where to. */
export type RangeKind =
  /** Merged cells, array formulas: only within one row. */
  | "block"
  /** Links: one row, or all jobs. */
  | "link"
  /** Tables and pivot sources: all jobs under a header that stays. */
  | "headed"
  /** Filters and sort states only describe a view, so they are stretched over the jobs. */
  | "view";

export class Rewriting {
  readonly wb: Workbook;
  readonly move: RowMove;
  readonly dry: boolean;

  constructor(wb: Workbook, move: RowMove, dry: boolean) {
    const { lastJob, inserted, to, sheet } = move;
    this.wb = wb;
    this.dry = dry;
    // Rows below the jobs only make room for the new one.
    this.move = {
      sheet,
      lastJob,
      inserted,
      to: (row) => (row > lastJob ? row + inserted : to(row)),
    };
  }

  isMoving(title: string): boolean {
    return sameName(title, this.move.sheet);
  }

  rowNow(row: number): number {
    return row === 1 ? 1 : Math.min(MAX_ROW, this.move.to(row));
  }

  /** Whether a formula in the tab `home` can hold a reference to a moving row, or one that cannot be read. */
  private concerns(formula: string, home: string): boolean {
    const moving = this.isMoving(home);
    if (!moving && !formula.includes("!")) return false;
    if (moving) return true;
    const read = tokenize(formula);
    return read.spansSheets || read.named.some((name) => this.isMoving(name));
  }

  private refuse(formula: string): never {
    unkept(
      tokenize(formula).spansSheets
        ? "a formula across several tabs"
        : SOME_JOBS,
    );
  }

  /** A formula of a cell, chart and so on; `home` is "" outside a tab. */
  formula(text: string, home: string): string {
    if (!this.concerns(text, home)) return text;
    // A pass that moves nothing: without these a formula can be neither unreadable nor a range.
    if (this.dry && this.move.inserted === 0 && !/[:!"'[]/.test(text))
      return text;
    return rewriteFormula(text, home, this.move) ?? this.refuse(text);
  }

  private onMoving(token: RefToken, home: string): boolean {
    const { sheet } = token;
    if (sheet.kind === "home") return this.isMoving(home);
    return sheet.kind === "local" && this.isMoving(sheet.name);
  }

  /** The references of a formula of the tab `home` to rows and columns of the moving tab. */
  movingRefs(formula: string, home: string): RefToken[] {
    return tokenize(formula).tokens.filter(
      (t): t is RefToken => t.kind === "ref" && this.onMoving(t, home),
    );
  }

  /** A defined name: relative rows are offsets from the cell that uses it, and stay. */
  name(text: string, home: string): string {
    const read = tokenize(text);
    const touches =
      this.isMoving(home) || read.named.some((n) => this.isMoving(n));
    if (read.spansSheets || ((read.broken || read.strayColon) && touches))
      this.refuse(text);
    return read.tokens
      .map((token) =>
        token.kind === "ref" &&
        this.onMoving(token, home) &&
        !token.ends.some((end) => end.row && !end.row.abs)
          ? this.formula(token.text, this.move.sheet)
          : token.text,
      )
      .join("");
  }

  /**
   * A formula of a colour rule or dropdown of the tab `home`, whose address
   * starts at row `from`, then `to`, and is `rows` high; `split` when the
   * address holds some of the jobs only.
   */
  rule(
    text: string,
    home: string,
    anchor: { from: number; to: number; rows: number; split: boolean },
  ): string {
    if (!this.concerns(text, home)) return text;
    const refs = this.movingRefs(text, home);
    const relative = refs.some((t) =>
      t.ends.some((end) => end.row && !end.row.abs),
    );
    if (anchor.rows === 1) {
      const plain = rewriteFormula(text, home, this.move);
      if (plain !== null) return plain;
    } else if (relative && !this.isMoving(home)) this.refuse(text);
    // Part of the address may land on row 2, where an offset of more than one row up leaves the sheet.
    if (
      anchor.split &&
      tokenize(text).tokens.some(
        (t) =>
          t.kind === "ref" &&
          t.ends.some(
            (end) => end.row && !end.row.abs && end.row.row - anchor.from < -1,
          ),
      )
    )
      this.refuse(text);
    return (
      rewriteRuleFormula(text, home, this.move, anchor) ?? this.refuse(text)
    );
  }

  /** The new rows of a range of the moving tab. */
  private rows(range: CellRange, kind: RangeKind): CellRange {
    const { lastJob, inserted } = this.move;
    const { top, bottom } = range;
    const grown = Math.min(MAX_ROW, bottom + inserted);
    if (kind === "view") {
      if (bottom === 1) return range;
      if (top > lastJob)
        return { ...range, top: top + inserted, bottom: grown };
      return {
        ...range,
        bottom: Math.min(MAX_ROW, Math.max(bottom, lastJob) + inserted),
      };
    }
    if (bottom === 1) return range;
    if (top > lastJob) return { ...range, top: top + inserted, bottom: grown };
    if (kind === "headed") {
      if (top === 1 && bottom >= lastJob) return { ...range, bottom: grown };
      unkept(SOME_JOBS);
    }
    if (top === bottom) {
      const row = this.rowNow(top);
      return { ...range, top: row, bottom: row };
    }
    if (kind === "block") unkept("merged cells across job rows");
    if (top <= 2 && bottom >= lastJob) return { ...range, bottom: grown };
    unkept(SOME_JOBS);
  }

  /** A range of the moving tab such as `A1:D6`. */
  range(ref: string, kind: RangeKind): string {
    const range = parseRange(ref);
    // Whole columns stay; whole rows follow the rule of formulas.
    if (!range) return this.formula(ref, this.move.sheet);
    const next = this.rows(range, kind);
    return next.top === range.top && next.bottom === range.bottom
      ? ref
      : formatRange(next);
  }

  sqref(sqref: string): string {
    return moveSqref(sqref, this.move);
  }

  /** Writes `value` to an attribute of the part at `path` unless the pass is dry or it is there already. */
  setAttr(path: string, el: XmlElement, name: string, value: string): void {
    if (this.dry || attr(el, name) === value) return;
    this.wb.parts.change(path);
    setAttr(el, name, value);
  }

  setText(path: string, el: XmlElement, value: string): void {
    if (this.dry || textOf(el) === value) return;
    this.wb.parts.change(path);
    setText(el, value);
  }

  attribute(
    path: string,
    el: XmlElement,
    name: string,
    next: (value: string) => string,
  ): void {
    const value = attr(el, name);
    if (value !== undefined) this.setAttr(path, el, name, next(value));
  }

  content(path: string, el: XmlElement, next: (text: string) => string): void {
    const text = textOf(el);
    if (text !== "") this.setText(path, el, next(text));
  }
}
