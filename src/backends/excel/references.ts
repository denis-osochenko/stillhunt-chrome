/**
 * Everything in the workbook that points at rows of the job tab (Excel storage HLD §5). Run before the rows move: each
 * reference is rewritten to where its rows will be. With `stay` nothing changes, and what no move could keep right
 * is refused with `FileUnsupported`.
 */
import type { Book, Tab } from "./xlsx/book";
import { FIRST, mapArea, mapSqref, PARTIAL, type RowMove } from "./moves";
import {
  mapFormula,
  parseBox,
  parseBoxes,
  shiftFormula,
  type Area,
  type FormulaRef,
} from "./xlsx/refs";
import { unsupported } from "./xlsx/problem";
import { decode, encodeText, type XmlElement } from "./xlsx/xml";

type Change = (ref: FormulaRef) => Area | null;

const FORMULA = "a formula that uses only some of the job rows";
const RULE = "a colour rule that uses only some of the job rows";
const DROPDOWN = "a dropdown that uses only some of the job rows";
const CHART = "a chart that shows only some of the job rows";
const RANGE_NAME = "a named range that covers only some of the job rows";
const SPARKLINE =
  "a small chart in a cell that shows only some of the job rows";
const PIVOT = "a pivot table of only some of the job rows";
const ACROSS_TABS = "a formula that adds up the same cells of several tabs";
const ARRAY = "a formula that fills several job rows";
const CONTROL = "a form control that uses only some of the job rows";
const PICTURE = "a picture of only some of the job rows";
const RULE_WALKS =
  "a colour rule that looks at other cells for each of some job rows";
const DROPDOWN_WALKS =
  "a dropdown whose choices change from one job row to the next";
const FOLLOWS = "a rule in another tab that follows the job rows";

export class References {
  private readonly main: string;

  constructor(
    private readonly book: Book,
    private readonly move: RowMove,
  ) {
    this.main = book.main.title.toLowerCase();
  }

  /** Every kind of reference, in the whole workbook. */
  run(): void {
    for (const tab of this.book.tabs) {
      this.tableFormulas(tab);
      // A look at the text saves parsing tabs that name no other tab.
      if (
        tab !== this.book.main &&
        !this.book.pkg.text(tab.part)?.includes("!")
      )
        continue;
      this.cellFormulas(tab);
      this.rules(tab);
      this.sparklines(tab);
      this.linkPlaces(tab);
      this.controls(tab);
    }
    this.names();
    this.charts();
    this.controlParts();
    this.pivotSources();
  }

  private isMain(sheet: string | null): boolean {
    return sheet?.toLowerCase() === this.main;
  }

  /** Whether `from:to` takes in the job tab. */
  private spansMain(from: string, to: string): boolean {
    const at = (t: string): number =>
      this.book.tabs.findIndex(
        (x) => x.title.toLowerCase() === t.toLowerCase(),
      );
    const main = this.book.tabs.indexOf(this.book.main);
    return at(from) <= main && main <= at(to);
  }

  private touchesJobs({ rows }: Area): boolean {
    return rows !== null && Math.max(rows[0].at, rows[1].at) >= FIRST;
  }

  /**
   * A range in the job tab from the top of the list to the row of its formula, or one above (`A$2:A7`): a number or a
   * total that runs down the list. It ends as far from its formula after the move. Null for any other range.
   */
  private running(
    { sheet, area }: FormulaRef,
    row: number,
    what = FORMULA,
  ): Area | null {
    const [a, b] = area.rows ?? [];
    if (!a || !b || a.fixed === b.fixed || row < FIRST) return null;
    if (sheet !== null && !this.isMain(sheet)) return null;
    const [top, end] = a.fixed ? [a, b] : [b, a];
    if (top.at > end.at || end.at > row) return null;
    // In the first row of the list it has to end below its start too.
    if (top.at > FIRST || end.at - row + FIRST < top.at)
      throw unsupported(what);
    const next = { ...end, at: end.at - row + this.move.to(row) };
    return { ...area, rows: a.fixed ? [a, next] : [next, b] };
  }

  /** The change for references that mean fixed cells. `what` is refused; null leaves such a reference as it is. */
  private exact(host: string | null, what: string | null): Change {
    return (ref) => {
      const { sheet, lastSheet, area, open } = ref;
      if (sheet !== null && lastSheet !== null) {
        if (what && this.spansMain(sheet, lastSheet) && this.touchesJobs(area))
          throw unsupported(ACROSS_TABS);
        return null;
      }
      if (!this.isMain(sheet ?? host)) return null;
      const [a, b] = area.rows ?? [];
      if (a && b) {
        const outside = !this.isMain(host);
        const several = a.at !== b.at;
        // One end of a worked-out range stands for the edge of the list, not for a job. Next to the job it is in, a
        // formula may start at its own row.
        const edge = open && !several && (a.fixed || outside);
        // The same answer however long the list is now: it may grow into any range that starts below its top.
        const inside = Math.min(a.at, b.at) > FIRST && (several || edge);
        // One end that walks down with the cells of another tab never meant the whole list.
        const walks = outside && a.fixed !== b.fixed;
        if (what !== null && (inside || walks)) throw unsupported(what);
        if (edge) return null;
      }
      const next = mapArea(area, this.move);
      if (next !== PARTIAL) return next;
      if (what === null) return null;
      throw unsupported(what);
    };
  }

  private setText(part: string, el: XmlElement, text: string): void {
    if (el.text === text) return;
    this.book.pkg.edit(part);
    el.text = text;
  }

  private setAttribute(
    part: string,
    el: XmlElement,
    name: string,
    value: string,
  ): void {
    if (el.attr(name) === value) return;
    this.book.pkg.edit(part);
    el.set(name, value);
  }

  private cellFormulas(tab: Tab): void {
    const onMain = tab === this.book.main;
    const exact = this.exact(tab.title, FORMULA);
    const masters = new Map<
      string,
      { text: string; row: number; col: number }
    >();
    const shared: { group: string; f: XmlElement; text: string }[] = [];
    /** Groups whose cells no longer hold the same formula. */
    const apart = new Set<string>();
    for (const { row, col, cell } of this.book.grid(tab).cells()) {
      const f = cell.first("f");
      if (f === undefined) continue;
      const change: Change = (ref) =>
        (onMain ? this.running(ref, row) : null) ?? exact(ref);
      const type = f.attr("t");
      if (type === "shared") {
        const group = f.attr("si") ?? "";
        if (f.text !== "") masters.set(group, { text: f.text, row, col });
        const m = masters.get(group);
        if (m === undefined) continue;
        const own = shiftFormula(m.text, row - m.row, col - m.col);
        const text = mapFormula(own, change);
        shared.push({ group, f, text });
        if (text !== own || (onMain && this.move.moves)) apart.add(group);
        continue;
      }
      if (onMain && (type === "array" || type === "dataTable"))
        this.fill(tab, f);
      if (type !== "dataTable")
        this.setText(tab.part, f, mapFormula(f.text, change));
    }
    for (const { group, f, text } of shared) {
      if (!apart.has(group)) continue;
      this.setText(tab.part, f, text);
      for (const name of ["t", "si", "ref"]) f.set(name, null);
    }
  }

  /** A formula with one result for several cells moves only when they are in one row. */
  private fill(tab: Tab, f: XmlElement): void {
    const box = parseBox(f.attr("ref") ?? "");
    if (box === null) return;
    if (box.r2 >= FIRST && (box.r1 !== box.r2 || f.attr("t") === "dataTable"))
      throw unsupported(ARRAY);
    this.setAttribute(
      tab.part,
      f,
      "ref",
      mapSqref(f.attr("ref") as string, this.move),
    );
  }

  /** Colour rules and dropdowns, also those newer programs keep in the extension list. */
  private rules(tab: Tab): void {
    const root = this.book.pkg.root(tab.part);
    const old = [
      ...root.all("conditionalFormatting"),
      ...(root.first("dataValidations")?.all("dataValidation") ?? []),
    ];
    const newer = [...(root.first("extLst")?.deep() ?? [])].filter(
      (e) => e.name === "conditionalFormatting" || e.name === "dataValidation",
    );
    for (const el of [...old, ...newer]) {
      const place = el.first("sqref");
      const sqref = place?.text ?? el.attr("sqref") ?? "";
      const next = tab === this.book.main ? mapSqref(sqref, this.move) : sqref;
      const what = el.name === "dataValidation" ? DROPDOWN : RULE;
      const change =
        tab === this.book.main
          ? this.onJobs(sqref, next, what)
          : this.elsewhere(tab, sqref, what);
      for (const f of el.deep()) {
        if (/^(f|formula\d?)$/.test(f.name) && f.elements().length === 0)
          this.setText(tab.part, f, mapFormula(f.text, change));
        // The limit of a colour scale or data bar can be a formula too.
        if (f.name === "cfvo") this.mapAttribute(tab.part, f, "val", change);
      }
      if (place) this.setText(tab.part, place, next);
      else this.setAttribute(tab.part, el, "sqref", next);
    }
  }

  /**
   * The formula of a rule in the job tab is written for the first cell of its range; the parts without `$` follow each
   * cell. For a rule on one row every part means a fixed cell. One on several rows that part keeps only what is the
   * same for each: its own row, a row above it, a range from the top of the list to it.
   */
  private onJobs(sqref: string, next: string, what: string): Change {
    const boxes = parseBoxes(sqref);
    const row = boxes[0]?.r1 ?? 1;
    const by = (parseBoxes(next)[0]?.r1 ?? 1) - row;
    const oneRow = boxes.every((b) => b.r1 === row && b.r2 === row);
    // As with ranges, one that starts below the first job counts before the list gets there.
    const part = boxes.some(
      (b) => b.r2 >= FIRST && (b.r1 > FIRST || b.r2 < this.move.last),
    );
    const exact = this.exact(this.book.main.title, what);
    return (ref) => {
      const { sheet, lastSheet, area } = ref;
      if (area.rows === null) return null;
      const [a, b] = area.rows;
      if (a.fixed && b.fixed) return exact(ref);
      if (oneRow) return this.running(ref, row, what) ?? exact(ref);
      if (!part) return null;
      const own = lastSheet === null && this.isMain(sheet ?? this.main);
      const range = a.fixed === b.fixed && a.at !== b.at;
      // The top of the range, or the first row of the tab: where the walking end has to stay below, also in the first job.
      const top = a.fixed ? a.at : b.fixed ? b.at : 1;
      const end = a.fixed ? b.at : a.at;
      if (!own || range || top > FIRST || end - row + FIRST < top)
        throw unsupported(what === DROPDOWN ? DROPDOWN_WALKS : RULE_WALKS);
      const shift = (x: typeof a): typeof a =>
        x.fixed ? x : { ...x, at: x.at + by };
      return { ...area, rows: [shift(a), shift(b)] };
    };
  }

  /** A rule in another tab. Its cells stay; the jobs it names move. */
  private elsewhere(tab: Tab, sqref: string, what: string): Change {
    const exact = this.exact(tab.title, what);
    const cell = parseBox(sqref);
    const single = cell !== null && cell.r1 === cell.r2 && cell.c1 === cell.c2;
    return (ref) => {
      const { area } = ref;
      if (area.rows === null) return null;
      const [a, b] = area.rows;
      if (single || (a.fixed && b.fixed)) return exact(ref);
      if (!this.isMain(ref.sheet)) return null;
      if (
        mapArea(area, this.move) === PARTIAL ||
        a.fixed !== b.fixed ||
        a.at === b.at ||
        Math.min(a.at, b.at) > FIRST
      )
        throw unsupported(FOLLOWS);
      return null;
    };
  }

  /** What a table fills a new row with. References without `$` belong to the row it was written for. */
  private tableFormulas(tab: Tab): void {
    const exact = this.exact(tab.title, FORMULA);
    for (const r of this.book.pkg.relationships(tab.part)) {
      if (r.type !== "table" || !this.book.pkg.has(r.target)) continue;
      for (const f of this.book.pkg.root(r.target).deep()) {
        if (!/^(calculatedColumn|totalsRow)Formula$/.test(f.name)) continue;
        const text = mapFormula(f.text, (ref) => {
          const [a, b] = ref.area.rows ?? [];
          const running = tab === this.book.main && a?.fixed !== b?.fixed;
          const own = running || a?.at === b?.at;
          return own && !(a?.fixed && b?.fixed) ? null : exact(ref);
        });
        this.setText(r.target, f, text);
      }
    }
  }

  /** Buttons and lists of another tab that read or write cells; in the job tab they refuse the file. */
  private controls(tab: Tab): void {
    const change = this.exact(tab.title, CONTROL);
    // At the end of the sheet, wrapped in alternatives for older programs.
    for (const top of this.book.pkg.root(tab.part).elements())
      if (top.name === "controls" || top.name === "AlternateContent")
        for (const el of top.deep())
          for (const name of ["linkedCell", "listFillRange"])
            this.mapAttribute(tab.part, el, name, change);
  }

  /** The same places in the parts of the controls: a new one, and an old one that need not be well-formed XML. */
  private controlParts(): void {
    const { pkg } = this.book;
    const change = this.exact(null, CONTROL);
    for (const name of pkg.names()) {
      if (/\/ctrlProps\/[^/]+\.xml$/i.test(name))
        for (const at of ["fmlaLink", "fmlaRange", "fmlaGroup", "fmlaTxbx"])
          this.mapAttribute(name, pkg.root(name), at, change);
      else if (/\.vml$/i.test(name))
        pkg.setText(
          name,
          (pkg.text(name) ?? "").replace(
            /(<(?:\w+:)?Fmla(?:Link|Range|Group|Txbx|Pict)>)([^<]*)/g,
            (all: string, tag: string, formula: string) => {
              const text = decode(formula);
              const next = mapFormula(text, change);
              return next === text ? all : tag + encodeText(next);
            },
          ),
        );
    }
  }

  private mapAttribute(
    part: string,
    el: XmlElement,
    name: string,
    change: Change,
  ): void {
    const text = el.attr(name);
    if (text !== undefined)
      this.setAttribute(part, el, name, mapFormula(text, change));
  }

  private sparklines(tab: Tab): void {
    const ext = this.book.pkg.root(tab.part).first("extLst");
    const change = this.exact(tab.title, SPARKLINE);
    for (const group of [...(ext?.deep() ?? [])])
      if (group.name === "sparklineGroup" || group.name === "sparkline") {
        const f = group.first("f");
        if (f) this.setText(tab.part, f, mapFormula(f.text, change));
        const at = group.first("sqref");
        if (at && tab === this.book.main)
          this.setText(tab.part, at, mapSqref(at.text, this.move));
      }
  }

  /** Links to a place in the workbook. One to a block of jobs has no better place to go. */
  private linkPlaces(tab: Tab): void {
    const links = this.book.pkg.root(tab.part).first("hyperlinks");
    const change = this.exact(tab.title, null);
    for (const link of links?.elements() ?? []) {
      this.mapAttribute(tab.part, link, "location", change);
    }
  }

  private names(): void {
    for (const el of this.book.root.first("definedNames")?.elements() ?? []) {
      // The names a program makes itself (filter, print area, those of saved views) say how a tab looks: never a
      // reason to refuse the file.
      const own = /^(_xlnm\.|z_[\da-f_]+\.wvu\.)/i.test(el.attr("name") ?? "");
      const exact = this.exact(null, own ? null : RANGE_NAME);
      const text = mapFormula(el.text, (ref) =>
        // Without `$` a name means a place relative to the cell that uses it.
        ref.area.rows?.every((r) => r.fixed) ? exact(ref) : null,
      );
      this.setText(this.book.part, el, text);
    }
  }

  private charts(): void {
    const { pkg } = this.book;
    const change = this.exact(null, CHART);
    /** The tab a drawing is in: a picture need not name it. */
    const home = new Map(
      this.book.tabs.flatMap((tab) =>
        pkg
          .relationships(tab.part)
          .filter((r) => r.type === "drawing")
          .map((r) => [r.target.toLowerCase(), tab.title]),
      ),
    );
    for (const name of pkg.names()) {
      const chart = /\/charts\/[^/]+\.xml$/i.test(name);
      if (!chart && !/\/drawings\/[^/]+\.xml$/i.test(name)) continue;
      const host = home.get(name.toLowerCase()) ?? null;
      if (!this.isMain(host) && !pkg.text(name)?.includes("!")) continue;
      const picture = this.exact(host, PICTURE);
      for (const el of pkg.root(name).deep()) {
        // A filtered chart also keeps its whole ranges, in `sqref`.
        if (chart && /^(f|sqref)$/.test(el.name) && el.elements().length === 0)
          this.setText(name, el, mapFormula(el.text, change));
        // A shape can show the text of a cell.
        if (el.name === "sp") this.mapAttribute(name, el, "textlink", change);
        // A picture can show a range as it looks now.
        if (el.name === "cameraTool")
          this.mapAttribute(name, el, "cellRange", picture);
      }
    }
  }

  private pivotSources(): void {
    for (const r of this.book.related()) {
      if (r.type !== "pivotCacheDefinition") continue;
      const source = this.book.pkg
        .root(r.target)
        .first("cacheSource")
        ?.first("worksheetSource");
      const ref = source?.attr("ref");
      if (!source || !ref || !this.isMain(source.attr("sheet") ?? null))
        continue;
      this.setAttribute(
        r.target,
        source,
        "ref",
        mapFormula(ref, this.exact(this.book.main.title, PIVOT)),
      );
    }
  }
}
