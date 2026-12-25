// Everything in a workbook that points at rows of the main tab, in one walk (Excel HLD §7).
// The same walk checks a file on every read (nothing moves) and rewrites it when rows move,
// so a kind of reference cannot be checked but forgotten in a save.
import {
  areaName,
  MAX_COL,
  MAX_ROW,
  parseArea,
  parseSqref,
  sqrefName,
  type Area,
} from "./a1";
import {
  formulaRefs,
  mapRefRows,
  shiftFormula,
  type FormulaRef,
} from "./formula-refs";
import { FIRST_JOB, type RowMap, type Rows } from "./row-map";
import type { Sheet } from "./sheet";
import { relId, sameName, type Workbook } from "./workbook";
import {
  attr,
  child,
  childrenOf,
  descendants,
  isElement,
  localName,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./xml";

/** Is told what cannot be kept right, in words that fit "contains …". */
export type Report = (what: string) => void;

/** Where a formula stands: in a cell of this row, "outside" the main tab (a name, a rule of another tab), or in anything else. */
type FormulaPlace = number | "outside" | undefined;

/** Moves text formulas and areas of one walk; every method returns undefined when nothing changes. */
export class ReferenceMover {
  private readonly names: string[];

  constructor(
    private readonly book: Workbook,
    readonly main: Sheet,
    readonly map: RowMap,
    readonly report: Report,
  ) {
    this.names = book.tabs().map((t) => t.name);
  }

  private at(name: string): number {
    return this.names.findIndex((n) => sameName(n, name));
  }

  private checkSpan(ref: FormulaRef, place: string): void {
    const [a, b] = (ref.sheet ?? "").split(":").map((n) => this.at(n));
    const main = this.at(this.main.name);
    const known = a !== undefined && b !== undefined && a >= 0 && b >= 0;
    if (known && (main < Math.min(a, b) || main > Math.max(a, b))) return;
    if ((ref.area.r2 ?? FIRST_JOB) < FIRST_JOB) return;
    this.report(`${place} that spans several tabs`);
  }

  /**
   * Without jobs, an area from row 2 on means the jobs to come and stays there,
   * unless it is about what stands there: every cell of it holds something,
   * as in a list of options. One filled column, such as a prepared formula or a
   * total, does not make it that.
   */
  private awaited({ r1, r2, c1, c2 }: Record<keyof Area, number | null>) {
    if (this.map.last >= FIRST_JOB || r1 !== FIRST_JOB || r2 === null)
      return false;
    for (let r = r1; r <= r2; r++)
      for (let c = c1 ?? 1; c <= (c2 ?? MAX_COL); c++)
        if (!this.main.isFilled(r, c)) return true;
    return false;
  }

  /** The last row of an awaited area: a row put in moves the end of a longer one, as in Excel. */
  private stay({ r1, r2 }: Rows): number {
    const to = this.map.area(r1, r2);
    return r1 === r2 || to === "split" ? r2 : to.r2;
  }

  /** The new rows of a reference to the main tab. */
  private target(
    ref: FormulaRef,
    home: Sheet | null,
    place: string,
    from: FormulaPlace,
  ): Rows | null {
    const { r1, r2, c1, c2 } = ref.area;
    if (r1 === null || r2 === null) return null;
    const name = ref.sheet ?? home?.name;
    if (name === undefined || !sameName(name, this.main.name)) return null;
    const { last } = this.map;
    const inJobs = r1 >= FIRST_JOB && r2 <= last;
    // "C2" in the formula of row 2 is the job's own cell, whatever it is used for.
    const own = home === this.main && r1 === from && !ref.fixed.r1;
    const to = this.map.area(r1, r2);
    if (!(own && r1 === r2) && this.awaited(ref.area)) {
      // "$A$2:A2" in row 2 counts "up to here": its end goes with the formula.
      const here = home === this.main && r2 === from && !ref.fixed.r2;
      return { r1, r2: here ? this.map.row(r2) : this.stay({ r1, r2 }) };
    }
    if (ref.anchor !== null && inJobs && !own) {
      // The first row stays the first row: "from here on", not "this job".
      if (r1 === FIRST_JOB) return null;
      if (ref.anchor === "range")
        this.report(`${place} that covers only some of the jobs`);
    }
    // "C2:C2" over the only job is a range over all jobs that has not grown yet;
    // so is "$A$2:$F$2" in a name or on another tab, while "C2:F2" is that job's cells.
    const outside =
      from === "outside" || (from !== undefined && home !== this.main);
    const all = c1 === c2 || (outside && ref.fixed.r1 && ref.fixed.r2);
    if (ref.range && r1 === r2 && r1 === last && r1 === FIRST_JOB && all)
      return { r1, r2: this.map.lastAfter };
    if (to !== "split") return to;
    this.report(`${place} that covers only some of the jobs`);
    return null;
  }

  /** A formula whose references name cells outright: a cell's, a name's, a chart's. */
  formula(
    text: string,
    home: Sheet | null,
    place: string,
    accept: (ref: FormulaRef) => boolean = () => true,
    from?: FormulaPlace,
  ): string | undefined {
    if (text === "") return undefined;
    const next = mapRefRows(text, (ref) =>
      accept(ref) ? this.target(ref, home, place, from) : null,
    );
    for (const ref of formulaRefs(text))
      if (ref.kind === "3d") this.checkSpan(ref, place);
    return next === text ? undefined : next;
  }

  /**
   * A formula of a rule: rows without `$` are read from the rule's first cell,
   * so they go where that cell goes; rows with `$` are ordinary references.
   * On another tab nothing says which job a row without `$` belongs to after a sort.
   */
  rule(
    text: string,
    home: Sheet,
    place: string,
    { top, moved }: { top: number; moved: number },
  ): string | undefined {
    const fixed =
      this.formula(
        text,
        home,
        place,
        (ref) => {
          if (ref.fixed.r1 && ref.fixed.r2) return true;
          const from = ref.area.r1 ?? 1;
          const jobs =
            sameName(ref.sheet ?? home.name, this.main.name) &&
            from <= this.map.last &&
            (ref.area.r2 ?? 1) >= FIRST_JOB;
          if (jobs && home !== this.main)
            this.report(
              `${place} on another tab that reads the jobs row by row`,
            );
          // "$B$2:B5" grows along the rule: "every job down to this one", true in any order.
          else if (jobs && ref.fixed.r1 !== ref.fixed.r2 && from > FIRST_JOB)
            this.report(`${place} that covers only some of the jobs`);
          // Read from the first job, it would point above the sheet.
          else if (jobs && !ref.fixed.r1 && FIRST_JOB + from - top < 1)
            this.report(`${place} that reads the jobs above its own`);
          return false;
        },
        home === this.main ? undefined : "outside",
      ) ?? text;
    const next = moved === 0 ? fixed : shiftFormula(fixed, moved, 0);
    return next === text ? undefined : next;
  }

  /** The areas a rule applies to and how far its first cell moved. */
  cells(sqref: string): { sqref: string; top: number; moved: number } {
    let areas: Area[];
    try {
      areas = parseSqref(sqref);
    } catch {
      areas = []; // "#REF!": it points nowhere
    }
    const topOf = (list: readonly Area[]): number =>
      list.reduce((top, a) => Math.min(top, a.r1), MAX_ROW);
    const top = topOf(areas);
    if (!this.map.moves || areas.length === 0)
      return { sqref, top: areas.length === 0 ? 1 : top, moved: 0 };
    const next = [
      ...this.map.cells(areas.filter((a) => !this.awaited(a))),
      ...areas
        .filter((a) => this.awaited(a))
        .map((a) => ({ ...a, r2: this.stay(a) })),
    ].sort((x, y) => x.r1 - y.r1 || x.c1 - y.c1);
    return { sqref: sqrefName(next), top, moved: topOf(next) - top };
  }

  /** An area attribute of the main tab that has to stay one area. */
  areaAttr(el: XmlElement, name: string, place: string): boolean {
    const area = parseArea(attr(el, name) ?? "");
    if (area === null) return false;
    const to = this.map.area(area.r1, area.r2);
    if (to === "split") {
      this.report(place);
      return false;
    }
    return setAreaAttr(el, name, { ...area, ...to });
  }

  /** Some programs write a place in the file as the address of the link ("#Jobs!A2"). */
  linkTargets(links: readonly XmlElement[], sheet: Sheet): void {
    const ids = new Set(links.map(relId));
    this.book.pkg.retarget(sheet.part, (id, target) => {
      if (!ids.has(id) || !target.startsWith("#")) return undefined;
      const to = this.formula(target.slice(1), sheet, "a link to a range");
      return to && `#${to}`;
    });
  }

  /** Rewrites the text of `el` with `formula` or `rule`; true when it changed. */
  static text(el: XmlElement, next: string | undefined): boolean {
    if (next === undefined) return false;
    setText(el, next);
    return true;
  }
}

/** True when the attribute changed. */
export function setAreaAttr(el: XmlElement, name: string, a: Area): boolean {
  const next = areaName(a);
  if (attr(el, name) === next) return false;
  setAttr(el, name, next);
  return true;
}

const anyOf = (changes: readonly boolean[]): boolean => changes.includes(true);

/** Conditional formats, dropdowns and their newer forms in extLst. */
export function moveRules(m: ReferenceMover, sheet: Sheet): boolean {
  const onMain = sheet === m.main;
  const root = sheet.root;
  const done: boolean[] = [];
  const owner = (
    el: XmlElement,
    formulas: XmlElement[],
    place: string,
    areas: { get: () => string; set: (v: string) => void },
  ): void => {
    const now = areas.get();
    const to = onMain ? m.cells(now) : { sqref: now, top: 1, moved: 0 };
    for (const f of formulas)
      done.push(ReferenceMover.text(f, m.rule(textOf(f), sheet, place, to)));
    for (const v of descendants(el, "cfvo")) {
      const val = attr(v, "type") === "formula" ? attr(v, "val") : undefined;
      const next = val && m.rule(val, sheet, place, to);
      if (!next) continue;
      setAttr(v, "val", next);
      done.push(true);
    }
    if (to.sqref === now) return;
    areas.set(to.sqref);
    done.push(true);
  };
  const byAttr = (el: XmlElement) => ({
    get: () => attr(el, "sqref") ?? "",
    set: (v: string) => setAttr(el, "sqref", v),
  });
  for (const cf of childrenOf(root, "conditionalFormatting"))
    owner(cf, descendants(cf, "formula"), "a colour rule", byAttr(cf));
  for (const list of childrenOf(root, "dataValidations"))
    for (const dv of childrenOf(list, "dataValidation"))
      owner(
        dv,
        [...childrenOf(dv, "formula1"), ...childrenOf(dv, "formula2")],
        "a dropdown",
        byAttr(dv),
      );
  const ext = child(root, "extLst");
  if (ext) {
    for (const f of descendants(ext, "sparklineGroup").flatMap((g) => [
      ...childrenOf(g, "f"),
      ...descendants(g, "sparkline").flatMap((s) => childrenOf(s, "f")),
    ]))
      done.push(
        ReferenceMover.text(f, m.formula(textOf(f), sheet, "a sparkline")),
      );
    const walk = (el: XmlElement): void => {
      for (const c of el.children.filter(isElement)) {
        const at = child(c, "sqref");
        if (!at) {
          walk(c);
          continue;
        }
        const areas = {
          get: () => textOf(at).trim(),
          set: (v: string) => setText(at, v),
        };
        const own = localName(c.name) === "sparkline";
        owner(c, own ? [] : descendants(c, "f"), "a rule", areas);
      }
    };
    walk(ext);
  }
  if (onMain)
    for (const el of [
      ...childrenOf(root, "protectedRanges").flatMap((p) =>
        childrenOf(p, "protectedRange"),
      ),
      ...childrenOf(root, "ignoredErrors").flatMap((p) =>
        childrenOf(p, "ignoredError"),
      ),
    ])
      owner(el, [], "a protected range", byAttr(el));
  return anyOf(done);
}

/** Links: where they sit on the main tab, and where they lead from any tab. */
export function moveLinks(m: ReferenceMover, sheet: Sheet): boolean {
  const list = child(sheet.root, "hyperlinks");
  if (!list) return false;
  const done: boolean[] = [];
  m.linkTargets(childrenOf(list, "hyperlink"), sheet);
  for (const link of childrenOf(list, "hyperlink")) {
    const location = attr(link, "location");
    const next =
      location && !location.startsWith("#")
        ? m.formula(location, sheet, "a link to a range")
        : undefined;
    if (next !== undefined) {
      setAttr(link, "location", next);
      done.push(true);
    }
    const area = parseArea(attr(link, "ref") ?? "");
    if (sheet !== m.main || area === null || !m.map.moves) continue;
    const [first = area, ...more] = m.map.cells([area]);
    done.push(setAreaAttr(link, "ref", first));
    // One link over several rows becomes one per run of rows.
    const at = list.children.indexOf(link);
    list.children.splice(
      at + 1,
      0,
      ...more.map((a) => {
        const copy = structuredClone(link);
        setAttr(copy, "ref", areaName(a));
        // The id must stay unique in the sheet.
        copy.attrs = copy.attrs.filter((x) => localName(x.name) !== "uid");
        return copy;
      }),
    );
  }
  return anyOf(done);
}

/** The formulas in the cells of a tab. */
export function moveCellFormulas(m: ReferenceMover, sheet: Sheet): boolean {
  const formulas = sheet.formulas();
  const next = formulas.map((f) =>
    m.formula(
      f.text,
      sheet,
      `a formula (${sheet.name}, row ${f.row})`,
      undefined,
      f.row,
    ),
  );
  if (next.every((n) => n === undefined)) return false;
  // Copies of one shared formula can move apart: each gets its own text first.
  sheet.unshareFormulas();
  formulas.forEach((f, i) => {
    const text = next[i];
    if (text !== undefined) setText(f.el, text);
  });
  return true;
}
