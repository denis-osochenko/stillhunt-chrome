/**
 * What every planner of a row move shares (excel HLD §4.1). A planner checks a
 * reference and queues the writes for it; nothing is written until the whole plan
 * has passed, so a refusal leaves the workbook as it was.
 */
import type { Sheet } from "../book/sheet";
import type { Workbook } from "../book/workbook";
import { unsupported } from "../errors";
import {
  attr,
  isElement,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "../container/xml";
import { formatRange, parseRange, type Range } from "./a1";
import { PartialRefError } from "./formula-refs";
import type { RowMap } from "./row-map";

export interface Ctx {
  readonly book: Workbook;
  readonly map: RowMap;
  readonly main: Sheet;
  /** Every tab title in tab order, chart sheets included. */
  readonly tabs: readonly string[];
  readonly writes: (() => void)[];
  /** Queues a write; it runs only when rows move, and touches the part it changes. */
  push(fn: () => void, part?: string): void;
}

export function makeCtx(book: Workbook, map: RowMap): Ctx {
  const writes: (() => void)[] = [];
  const ctx: Ctx = {
    book,
    map,
    main: book.main(),
    tabs: book.tabTitles(),
    writes,
    push(fn, part) {
      // An identity map writes nothing (excel HLD §4.1): the checks still run.
      if (map.identity) return;
      writes.push(() => {
        fn();
        if (part !== undefined) book.pkg.touch(part);
      });
    },
  };
  return ctx;
}

/** Sets an attribute when its value differs; the part is touched only then. */
export function setAttrIfChanged(
  ctx: Ctx,
  part: string,
  el: XmlElement,
  name: string,
  value: string | undefined,
): void {
  if (value === undefined || value === attr(el, name)) return;
  ctx.push(() => setAttr(el, name, value), part);
}

/** Replaces the text of an element when it differs. */
export function setTextIfChanged(
  ctx: Ctx,
  part: string,
  el: XmlElement,
  text: string,
): void {
  if (text === textOf(el)) return;
  ctx.push(() => setText(el, text), part);
}

/** Visits an element and every element below it, in document order. */
export function forEachElement(
  el: XmlElement,
  fn: (e: XmlElement) => void,
): void {
  fn(el);
  for (const n of el.children) {
    if (isElement(n)) forEachElement(n, fn);
  }
}

export const TEXTS = {
  relative:
    "a name, colour rule or dropdown with a relative reference to the job rows",
  tabs: "a formula that works over several tabs",
};

/**
 * Runs a mapping and turns its partial-reference errors into the refusal text for
 * the place they sit in. Other errors pass through.
 */
export function mapping<T>(
  fn: () => T,
  texts: { partial: string; tabs?: string },
): T {
  try {
    return fn();
  } catch (e) {
    if (!(e instanceof PartialRefError)) throw e;
    if (e.why === "partial") throw unsupported(texts.partial);
    if (e.why === "tabs") throw unsupported(texts.tabs ?? TEXTS.tabs);
    throw unsupported(TEXTS.relative);
  }
}

/** How many job rows (rows 2 to last) lie in a span of rows. */
export function jobRowsIn(last: number, a: number, b: number): number {
  const lo = Math.max(Math.min(a, b), 2);
  const hi = Math.min(Math.max(a, b), last);
  return Math.max(0, hi - lo + 1);
}

/** A range whose rows move as one piece; null when it splits (rows are not one run). */
export function movedRange(map: RowMap, r: Range): Range | null {
  const runs = map.spans(r.from.row, r.to.row);
  const run = runs[0];
  if (runs.length !== 1 || !run) return null;
  return {
    from: { row: run.from, col: r.from.col },
    to: { row: run.to, col: r.to.col },
  };
}

/** Reads a cell range or fails the file: a range we cannot read must not be guessed at. */
export function readRange(a1: string): Range {
  const r = parseRange(a1);
  if (!r) throw unsupported(`a range that can't be read (${a1})`);
  return r;
}

/** A sqref-style list: the ranges in ascending order, joined by spaces. */
export function sqrefText(ranges: readonly Range[]): string {
  return ranges.map(formatRange).join(" ");
}

/** Whether a part's text can hold a reference to the tab: its title, plain or escaped, occurs. */
export function mentions(text: string, title: string): boolean {
  const lower = text.toLowerCase();
  const names = [title, title.replaceAll("'", "''")];
  return names.some(
    (n) => lower.includes(n.toLowerCase()) || lower.includes(escapedLower(n)),
  );
}

function escapedLower(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .toLowerCase();
}
