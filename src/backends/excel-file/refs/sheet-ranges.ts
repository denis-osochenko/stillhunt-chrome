/**
 * Ranges of a tab and what sits on them (excel HLD §4.1): colour rules and
 * dropdowns, sparklines, the main tab's areas, merges, filters and tables.
 */
import { formatCell, formatRange, parseCell, type Range } from "./a1";
import { mapFormula, type RefScope } from "./formula-refs";
import type { Sheet } from "../book/sheet";
import type { Package } from "../container/package";
import {
  attr,
  child,
  descendants,
  localName,
  textOf,
  type XmlElement,
} from "../container/xml";
import { unsupported } from "../errors";
import {
  type Ctx,
  forEachElement,
  jobRowsIn,
  mapping,
  movedRange,
  readRange,
  setAttrIfChanged,
  setTextIfChanged,
  sqrefText,
} from "./plan";

const RULE_TEXT = {
  partial: "a colour rule or dropdown that uses only some of the job rows",
};
const RULE_FORMULAS = ["formula", "formula1", "formula2", "f"];
const CFVO_KEYWORDS = new Set(["min", "max", "autoMin", "autoMax"]);
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

function scopeOf(ctx: Ctx, sheet: Sheet): RefScope {
  return { main: ctx.main.title, home: sheet.title, tabs: ctx.tabs };
}

/** The ranges of a sqref, each cut into the runs its rows move to, in ascending order. */
function movedAreas(ctx: Ctx, areas: readonly Range[]): Range[] {
  const out: Range[] = [];
  for (const a of areas) {
    for (const run of ctx.map.spans(a.from.row, a.to.row)) {
      out.push({
        from: { row: run.from, col: a.from.col },
        to: { row: run.to, col: a.to.col },
      });
    }
  }
  return out.sort((x, y) => x.from.row - y.from.row || x.from.col - y.from.col);
}

/** Colour rules and dropdowns of every tab, and sparklines; their areas move on the main tab only. */
export function planRules(ctx: Ctx, sheet: Sheet): void {
  const isMain = sheet.part === ctx.main.part;
  forEachElement(sheet.root, (el) => {
    const local = localName(el.name);
    if (local === "conditionalFormatting" || local === "dataValidation") {
      planRule(ctx, sheet, el, isMain);
    } else if (local === "sparkline") {
      planSparkline(ctx, sheet, el, isMain);
    } else if (local === "sparklineGroup") {
      planDateAxis(ctx, sheet, el);
    }
  });
}

function planRule(
  ctx: Ctx,
  sheet: Sheet,
  rule: XmlElement,
  isMain: boolean,
): void {
  const attrSqref = attr(rule, "sqref");
  const sqrefEl = attrSqref === undefined ? child(rule, "sqref") : undefined;
  const sqref = attrSqref ?? (sqrefEl ? textOf(sqrefEl) : undefined);
  if (sqref === undefined) return;
  const areas = sqref
    .split(/\s+/)
    .filter((p) => p !== "")
    .map(readRange);
  // Relative marks read from the area's first row, so they move with that row.
  const top = Math.min(...areas.map((a) => a.from.row));
  const moved = movedAreas(ctx, areas);
  const base = { from: top, to: moved[0]?.from.row ?? top };
  const scope = scopeOf(ctx, sheet);
  forEachFormula(rule, (el) => {
    const text = textOf(el);
    if (text === "") return;
    const next = mapping(
      () => mapFormula(text, scope, ctx.map, base),
      RULE_TEXT,
    );
    setTextIfChanged(ctx, sheet.part, el, next);
  });
  // A colour scale, data bar or icon set may take a cell as its value (excel HLD §4.1).
  forEachElement(rule, (el) => {
    const val = attr(el, "val");
    if (localName(el.name) !== "cfvo" || val === undefined) return;
    if (CFVO_KEYWORDS.has(attr(el, "type") ?? "") || PLAIN_NUMBER.test(val)) {
      return;
    }
    const next = mapping(
      () => mapFormula(val, scope, ctx.map, base),
      RULE_TEXT,
    );
    setAttrIfChanged(ctx, sheet.part, el, "val", next);
  });
  if (!isMain) return;
  const next = sqrefText(moved);
  if (attrSqref !== undefined) {
    setAttrIfChanged(ctx, sheet.part, rule, "sqref", next);
  } else if (sqrefEl) {
    setTextIfChanged(ctx, sheet.part, sqrefEl, next);
  }
}

/** Every formula element below a rule, in document order. */
function forEachFormula(el: XmlElement, fn: (e: XmlElement) => void): void {
  forEachElement(el, (e) => {
    if (e !== el && RULE_FORMULAS.includes(localName(e.name))) fn(e);
  });
}

/** A sparkline group's own formula, the date axis, is mapped like a sparkline's data range. */
function planDateAxis(ctx: Ctx, sheet: Sheet, group: XmlElement): void {
  const f = child(group, "f");
  const formula = f ? textOf(f) : "";
  if (!f || formula === "") return;
  const loc = descendants(group, "sqref")[0];
  const first = loc ? (textOf(loc).trim().split(/\s+/)[0] ?? "") : "A1";
  const addr = formatCell(readRange(first).from);
  const next = mapping(
    () => mapFormula(formula, scopeOf(ctx, sheet), ctx.map),
    {
      partial: `a formula in ${sheet.title}!${addr} that uses only some of the job rows`,
    },
  );
  setTextIfChanged(ctx, sheet.part, f, next);
}

function planSparkline(
  ctx: Ctx,
  sheet: Sheet,
  sparkline: XmlElement,
  isMain: boolean,
): void {
  const f = child(sparkline, "f");
  const sq = child(sparkline, "sqref");
  if (!sq) return;
  const first = readRange(textOf(sq).trim().split(/\s+/)[0] ?? "");
  const addr = formatCell(first.from);
  const formula = f ? textOf(f) : "";
  if (f && formula !== "") {
    const own = isMain ? { row: first.from.row } : {};
    const next = mapping(
      () => mapFormula(formula, { ...scopeOf(ctx, sheet), ...own }, ctx.map),
      {
        partial: `a formula in ${sheet.title}!${addr} that uses only some of the job rows`,
      },
    );
    setTextIfChanged(ctx, sheet.part, f, next);
  }
  if (isMain) {
    const areas = textOf(sq)
      .split(/\s+/)
      .filter((p) => p !== "")
      .map(readRange);
    setTextIfChanged(ctx, sheet.part, sq, sqrefText(movedAreas(ctx, areas)));
  }
}

/** The main tab's areas: ignored errors, protected ranges, merges, filters and sort states. */
export function planAreas(ctx: Ctx, sheet: Sheet): void {
  const part = sheet.part;
  const map = ctx.map;
  forEachElement(sheet.root, (el) => {
    const local = localName(el.name);
    const ref = attr(el, "ref");
    const sqref = attr(el, "sqref");
    if (
      (local === "ignoredError" || local === "protectedRange") &&
      sqref !== undefined
    ) {
      const areas = sqref
        .split(/\s+/)
        .filter((p) => p !== "")
        .map(readRange);
      setAttrIfChanged(
        ctx,
        part,
        el,
        "sqref",
        sqrefText(movedAreas(ctx, areas)),
      );
    } else if (
      (local === "inputCells" || local === "cellWatch") &&
      attr(el, "r") !== undefined
    ) {
      // A scenario's input cell and a cell watch are single cells: they move with their row.
      const pos = parseCell(attr(el, "r") ?? "");
      if (pos) {
        const next = formatCell({ row: ctx.map.row(pos.row), col: pos.col });
        setAttrIfChanged(ctx, part, el, "r", next);
      }
    } else if (local === "mergeCell" && ref !== undefined) {
      const r = readRange(ref);
      const refuse = () => unsupported("merged cells across job rows");
      const jobs = jobRowsIn(ctx.map.last, r.from.row, r.to.row);
      if (jobs > 1) throw refuse();
      // A job row merged with the header or a row below the list is refused whether or not rows move.
      if (jobs === 1 && (r.from.row < 2 || r.to.row > ctx.map.last)) {
        throw refuse();
      }
      const moved = movedRange(map, r);
      if (!moved) throw refuse();
      setAttrIfChanged(ctx, part, el, "ref", formatRange(moved));
    } else if (
      (local === "autoFilter" || local === "sortState") &&
      ref !== undefined
    ) {
      // A filter always runs from the header to the last job row (excel HLD §4.1).
      const r = readRange(ref);
      const s = map.filterSpan(r.from.row, r.to.row);
      setAttrIfChanged(
        ctx,
        part,
        el,
        "ref",
        formatRange({
          from: { row: s.from, col: r.from.col },
          to: { row: s.to, col: r.to.col },
        }),
      );
      moveConditions(ctx, part, el);
    }
  });
}

/** The sort conditions of a filter or sort state follow its rows, like their parent (excel HLD §4.1). */
function moveConditions(ctx: Ctx, part: string, parent: XmlElement): void {
  forEachElement(parent, (el) => {
    if (el === parent || localName(el.name) !== "sortCondition") return;
    const ref = attr(el, "ref");
    if (ref === undefined) return;
    const r = readRange(ref);
    const s = ctx.map.filterSpan(r.from.row, r.to.row);
    setAttrIfChanged(
      ctx,
      part,
      el,
      "ref",
      formatRange({
        from: { row: s.from, col: r.from.col },
        to: { row: s.to, col: r.to.col },
      }),
    );
  });
}

const TABLE_PARTIAL = "a table that covers only some of the job rows";

/** Table parts of the main tab: their ranges follow the rows, and a totals row is refused. */
export function planTables(ctx: Ctx, pkg: Package): void {
  const main = ctx.main.part;
  for (const rel of pkg.rels(main)) {
    if (rel.external || !rel.type.endsWith("/table") || !pkg.has(rel.target)) {
      continue;
    }
    const root = pkg.xml(rel.target).root;
    if (Number.parseInt(attr(root, "totalsRowCount") ?? "0", 10) > 0) {
      throw unsupported("a table with a totals row");
    }
    const spanned = (el: XmlElement, name: string): void => {
      const r = readRange(attr(el, name) ?? "");
      const s = ctx.map.span(r.from.row, r.to.row);
      if (!s) throw unsupported(TABLE_PARTIAL);
      setAttrIfChanged(
        ctx,
        rel.target,
        el,
        name,
        formatRange({
          from: { row: s.from, col: r.from.col },
          to: { row: s.to, col: r.to.col },
        }),
      );
    };
    if (attr(root, "ref") !== undefined) spanned(root, "ref");
    forEachElement(root, (el) => {
      const local = localName(el.name);
      if (
        el !== root &&
        (local === "autoFilter" || local === "sortState") &&
        attr(el, "ref") !== undefined
      ) {
        spanned(el, "ref");
        moveConditions(ctx, rel.target, el);
      }
    });
  }
}
