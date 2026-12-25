/**
 * Names, charts, pivot sources and the controls of a tab (excel HLD §4.1): the
 * defined names of the workbook, the formulas of charts, the worksheet sources of
 * pivot caches, and the cell links of drawings, controls and VML shapes.
 */
import { formatRange } from "./a1";
import { mapFormula, type Follow, type RefScope } from "./formula-refs";
import type { Sheet } from "../book/sheet";
import { calcChainOf, dropCalcChain } from "../book/workbook";
import type { Package } from "../container/package";
import {
  XmlError,
  attr,
  descendants,
  isElement,
  localName,
  textOf,
  type XmlElement,
} from "../container/xml";
import { unsupported } from "../errors";
import {
  type Ctx,
  forEachElement,
  mapping,
  mentions,
  readRange,
  setAttrIfChanged,
  setTextIfChanged,
} from "./plan";

const CONTROL_ATTRS = new Set([
  "textlink",
  "fmlaLink",
  "fmlaRange",
  "fmlaTxbx",
  "fmlaGroup",
]);
/** The same links written as VML elements (`x:FmlaLink`), matched without case. */
const CONTROL_ELEMENTS = new Set([
  "fmlalink",
  "fmlarange",
  "fmlatxbx",
  "fmlagroup",
]);
const CONTROL_TEXT = {
  partial: "a colour rule or dropdown that uses only some of the job rows",
};
const CHART_TEXT = {
  partial: "a chart that uses only some of the job rows",
};

function lastSegment(type: string): string {
  return type.slice(type.lastIndexOf("/") + 1);
}

/** Defined names of the workbook. Names local to the main tab are its own cells; the filter follows the filter span. */
export function planNames(ctx: Ctx, pkg: Package, part: string): void {
  const main = ctx.main.title;
  for (const el of descendants(pkg.xml(part).root, "definedName")) {
    const name = attr(el, "name") ?? "";
    const local = attr(el, "localSheetId");
    const home =
      local !== undefined && /^\d+$/.test(local)
        ? (ctx.tabs[Number(local)] ?? "")
        : "";
    const onMain = home.toLowerCase() === main.toLowerCase();
    const text = textOf(el);
    if (!onMain && !mentions(text, main)) continue;
    const xlnm = name.startsWith("_xlnm.");
    // Print areas stay as they are when they cover only some job rows (excel HLD §4.1).
    const follow: Follow =
      name === "_xlnm._FilterDatabase" && onMain
        ? "filter"
        : name.startsWith("_xlnm.Print_")
          ? "keep"
          : "span";
    const scope: RefScope = { main, home, tabs: ctx.tabs };
    const next = mapping(
      () => mapFormula(text, scope, ctx.map, xlnm ? undefined : "name", follow),
      {
        partial: `the named range “${name}”, which covers only some of the job rows`,
      },
    );
    setTextIfChanged(ctx, part, el, next);
  }
}

/** The formulas of charts, with their sheet names written out. */
export function planCharts(ctx: Ctx, pkg: Package): void {
  const scope: RefScope = { main: ctx.main.title, home: "", tabs: ctx.tabs };
  for (const name of pkg.names()) {
    if (!(pkg.contentType(name) ?? "").includes("chart")) continue;
    if (!mentions(pkg.text(name), ctx.main.title)) continue;
    forEachElement(pkg.xml(name).root, (el) => {
      // A filtered series keeps its range in c15:sqref, next to the f element.
      const kind = localName(el.name);
      if (kind !== "f" && kind !== "sqref") return;
      const text = textOf(el);
      if (text === "") return;
      const next = mapping(() => mapFormula(text, scope, ctx.map), CHART_TEXT);
      setTextIfChanged(ctx, name, el, next);
    });
  }
}

/**
 * Pivot caches whose source is the main tab: their range follows the span. A
 * pivot table placed on the main tab is refused: its cells would move with the
 * job rows and its location would not (excel HLD §4.1).
 */
export function planPivots(ctx: Ctx, pkg: Package): void {
  if (pkg.rels(ctx.main.part).some((r) => lastSegment(r.type) === "pivotTable"))
    throw unsupported("a pivot table in the tracker tab");
  const main = ctx.main.title.toLowerCase();
  for (const name of pkg.names()) {
    if (!(pkg.contentType(name) ?? "").includes("pivotCacheDefinition"))
      continue;
    if (!mentions(pkg.text(name), ctx.main.title)) continue;
    for (const src of descendants(pkg.xml(name).root, "worksheetSource")) {
      if ((attr(src, "sheet") ?? "").toLowerCase() !== main) continue;
      const ref = attr(src, "ref");
      if (ref === undefined) continue;
      const r = readRange(ref);
      const s = ctx.map.span(r.from.row, r.to.row);
      if (!s) {
        throw unsupported("a pivot table that uses only some of the job rows");
      }
      setAttrIfChanged(
        ctx,
        name,
        src,
        "ref",
        formatRange({
          from: { row: s.from, col: r.from.col },
          to: { row: s.to, col: r.to.col },
        }),
      );
    }
  }
}

/** The calculation chain is dropped with its relationship when rows move (excel HLD §4.1). */
export function planCalcChain(ctx: Ctx, pkg: Package, part: string): void {
  if (!calcChainOf(pkg, part)) return;
  ctx.push(() => dropCalcChain(pkg, part));
}

/**
 * The cell links of a tab's drawings, control properties and VML shapes. A link
 * refers to cells of the tab that holds the drawing (excel HLD §4.1).
 */
export function planControls(ctx: Ctx, pkg: Package, sheet: Sheet): void {
  const linked = pkg
    .rels(sheet.part)
    .filter(
      (r) =>
        !r.external &&
        ["drawing", "vmlDrawing", "ctrlProp"].includes(lastSegment(r.type)),
    )
    .map((r) => r.target);
  const parts = [sheet.part, ...linked].filter(
    (p, i, all) => all.indexOf(p) === i && pkg.has(p),
  );
  const scope: RefScope = {
    main: ctx.main.title,
    home: sheet.title,
    tabs: ctx.tabs,
  };
  for (const part of parts) {
    // A link on the main tab may be unqualified; elsewhere it must name the main tab.
    const onMain = sheet.part === ctx.main.part;
    if (!onMain && !mentions(pkg.text(part), ctx.main.title)) continue;
    let root: XmlElement;
    try {
      root = pkg.xml(part).root;
    } catch (e) {
      // An unreadable VML is refused with the notes of the main tab, not here.
      if (e instanceof XmlError) continue;
      throw e;
    }
    forEachElement(root, (el) => {
      for (const [attrName] of el.attrs) {
        if (!CONTROL_ATTRS.has(attrName)) continue;
        const value = attr(el, attrName) ?? "";
        if (value === "") continue;
        const next = mapping(
          () => mapFormula(value, scope, ctx.map),
          CONTROL_TEXT,
        );
        setAttrIfChanged(ctx, part, el, attrName, next);
      }
      for (const c of el.children) {
        if (!isElement(c)) continue;
        if (!CONTROL_ELEMENTS.has(localName(c.name).toLowerCase())) continue;
        const value = textOf(c);
        if (value === "") continue;
        const next = mapping(
          () => mapFormula(value, scope, ctx.map),
          CONTROL_TEXT,
        );
        setTextIfChanged(ctx, part, c, next);
      }
    });
  }
}
