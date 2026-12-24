/**
 * Every place outside the moved cells themselves that names cells, and the one
 * rule for mapping what it names (excel LLD §6.3). `checkCompatible` and the
 * move read the same list, so nothing is accepted that a move cannot keep right.
 */
import { cellRef } from "./cells";
import {
  isDynamicRange,
  renderRef,
  rowsOf,
  tokenize,
  translateFormula,
  withRows,
  type Ref,
  type Token,
} from "./formula";
import { relKind } from "./package";
import { mapArea, type RowMap } from "./row-map";
import type { SheetRef, Workbook } from "./workbook";
import {
  attr,
  child,
  elements,
  setAttr,
  setText,
  textOf,
  walk,
  type XmlElement,
} from "./xml";

export interface Holder {
  /** For the refusal: "a chart", "the named range Jobs", … */
  subject: string;
  /** The tab a reference without a sheet name means. */
  home?: string;
  text: string;
  write(text: string): void;
  /** A rule of the moved tab: relative rows are offsets, re-anchored by the move. */
  rule?: true;
  /** A print area that cannot be kept is left as written. */
  lenient?: true;
}

export type Problem = "partial" | "span" | "dynamic";

export interface MapContext {
  main: string;
  /** All tabs in order, for 3-D spans. */
  sheets: readonly string[];
  map: RowMap;
}

export const sameName = (a: string | undefined, b: string): boolean =>
  a !== undefined && a.toLowerCase() === b.toLowerCase();

function spansMain(ref: Ref, ctx: MapContext): boolean {
  const at = (name: string | undefined): number =>
    ctx.sheets.findIndex((s) => sameName(name, s));
  const [a, b, main] = [at(ref.sheet), at(ref.sheetEnd), at(ctx.main)];
  return main >= Math.min(a, b) && main <= Math.max(a, b);
}

/** The reference after the move; a string says why it cannot be kept. */
function mapRef(
  ref: Ref,
  holder: Pick<Holder, "home" | "rule">,
  ctx: MapContext,
): Ref | Problem {
  const rows = rowsOf(ref);
  if (rows === null) return ref;
  if (holder.rule) {
    const first = ref.from.absRow;
    const last = ref.to?.absRow ?? first;
    if (!first && !last) return ref;
    if (first !== last) {
      const fixed = (first ? ref.from.row : ref.to?.row) as number;
      return fixed <= 2 || fixed >= ctx.map.jobEnd ? ref : "partial";
    }
  }
  const next = mapArea(rows, ctx.map);
  return next ? withRows(ref, next) : "partial";
}

/** The formula with its references to the moved tab mapped. */
export function mapFormula(
  formula: string,
  holder: Pick<Holder, "home" | "rule">,
  ctx: MapContext,
): { text: string } | { problem: Problem } {
  const home = holder.home !== undefined && sameName(holder.home, ctx.main);
  if (!home && !formula.includes("!")) return { text: formula };
  const tokens: Token[] = tokenize(formula);
  let text = "";
  for (const [i, token] of tokens.entries()) {
    if (token.type !== "ref") {
      text += token.text;
      continue;
    }
    const { ref } = token;
    if (ref.sheetEnd !== undefined && !ref.external && spansMain(ref, ctx))
      return { problem: "span" };
    const ours =
      !ref.external &&
      ref.sheetEnd === undefined &&
      (ref.sheet === undefined ? home : sameName(ref.sheet, ctx.main));
    if (!ours) {
      text += token.text;
      continue;
    }
    if (isDynamicRange(tokens, i)) return { problem: "dynamic" };
    const next = mapRef(ref, holder, ctx);
    if (typeof next === "string") return { problem: next };
    text += renderRef(next) === renderRef(ref) ? token.text : renderRef(next);
  }
  return { text };
}

const textHolder = (
  el: XmlElement,
  subject: string,
  extra: Partial<Holder> = {},
): Holder => ({
  subject,
  text: textOf(el),
  write: (text) => setText(el, text),
  ...extra,
});

const attrHolder = (
  el: XmlElement,
  name: string,
  subject: string,
  extra: Partial<Holder> = {},
): Holder[] => {
  const text = attr(el, name);
  return text === undefined
    ? []
    : [{ subject, text, write: (v) => setAttr(el, name, v), ...extra }];
};

/** Formulas of the cells; a shared formula's members read as their own copy. */
function cellHolders(wb: Workbook, sheet: SheetRef): Holder[] {
  const out: Holder[] = [];
  const masters = new Map<string, { row: number; col: number; text: string }>();
  const members: [number, number, XmlElement][] = [];
  for (const [row, { cells }] of wb.worksheet(sheet).rows)
    for (const [col, c] of cells) {
      const f = child(c, "f");
      if (!f) continue;
      const shared = attr(f, "t") === "shared";
      if (shared && attr(f, "ref") !== undefined)
        masters.set(attr(f, "si") ?? "", { row, col, text: textOf(f) });
      if (shared && attr(f, "ref") === undefined) members.push([row, col, f]);
      else if (textOf(f) !== "") out.push(cellHolder(f, sheet, row, col));
    }
  for (const [row, col, f] of members) {
    const master = masters.get(attr(f, "si") ?? "");
    if (!master) continue;
    const holder = cellHolder(f, sheet, row, col);
    holder.text = translateFormula(
      master.text,
      row - master.row,
      col - master.col,
    );
    out.push(holder);
  }
  return out;
}

const cellHolder = (
  f: XmlElement,
  sheet: SheetRef,
  row: number,
  col: number,
): Holder =>
  textHolder(f, `a formula in ${sheet.name}!${cellRef(row, col)}`, {
    home: sheet.name,
  });

/** Conditional formats and validations, in both their forms. */
function ruleHolders(sheet: SheetRef, el: XmlElement, main: string): Holder[] {
  const format = el.local === "conditionalFormatting";
  const subject = `a ${format ? "conditional format" : "validation rule"} on the “${sheet.name}” tab`;
  const extra: Partial<Holder> = {
    home: sheet.name,
    ...(sameName(sheet.name, main) ? { rule: true as const } : {}),
  };
  const out: Holder[] = [];
  for (const node of walk(el)) {
    // <formula> and <formula1>; their x14 forms wrap an <xm:f>.
    if (/^(formula[12]?|f)$/.test(node.local) && elements(node).length === 0)
      out.push(textHolder(node, subject, extra));
    else if (node.local === "cfvo")
      out.push(...attrHolder(node, "val", subject, extra));
  }
  return out;
}

function worksheetHolders(
  wb: Workbook,
  sheet: SheetRef,
  main: string,
): Holder[] {
  const out = cellHolders(wb, sheet);
  const tab = `on the “${sheet.name}” tab`;
  const visit = (el: XmlElement): void => {
    for (const node of elements(el)) {
      if (node.local === "sheetData") continue;
      if (
        node.local === "conditionalFormatting" ||
        node.local === "dataValidation"
      )
        out.push(...ruleHolders(sheet, node, main));
      else if (node.local === "hyperlink")
        out.push(
          ...attrHolder(node, "location", `a link ${tab}`, {
            home: sheet.name,
          }),
        );
      else if (node.local === "sparklineGroup") {
        for (const f of walk(node))
          if (f.local === "f")
            out.push(textHolder(f, `a sparkline ${tab}`, { home: sheet.name }));
      } else visit(node);
    }
  };
  visit(wb.worksheet(sheet).root);
  for (const rel of wb.pkg.rels(sheet.path)) {
    if (rel.external) continue;
    const kind = relKind(rel.type);
    if (kind === "drawing")
      for (const node of walk(wb.pkg.xml(rel.target).root))
        out.push(
          ...attrHolder(node, "textlink", `a linked text box ${tab}`, {
            home: sheet.name,
          }),
        );
    if (kind === "table") {
      const root = wb.pkg.xml(rel.target).root;
      for (const node of walk(root))
        if (
          node.local === "calculatedColumnFormula" ||
          node.local === "totalsRowFormula"
        )
          out.push(
            textHolder(node, `the table ${attr(root, "name") ?? ""}`, {
              home: sheet.name,
            }),
          );
    }
  }
  return out;
}

function nameHolders(wb: Workbook): Holder[] {
  const sheets = wb.sheets;
  return wb.definedNames().flatMap((d) => {
    // The filter's range is a layout reference: the move only ever grows it.
    if (d.name === "_xlnm._FilterDatabase") return [];
    const home =
      d.localSheetId === undefined ? undefined : sheets[d.localSheetId]?.name;
    return [
      textHolder(d.el, `the named range ${d.name}`, {
        ...(home === undefined ? {} : { home }),
        ...(d.name === "_xlnm.Print_Area" ? { lenient: true as const } : {}),
      }),
    ];
  });
}

export const isChartPart = (wb: Workbook, path: string): boolean =>
  /(drawingml\.chart|chartex)\+xml$/.test(wb.pkg.contentType(path) ?? "");

function chartHolders(wb: Workbook): Holder[] {
  return wb.pkg
    .names()
    .filter((path) => isChartPart(wb, path))
    .flatMap((path) =>
      [...walk(wb.pkg.xml(path).root)]
        .filter((el) => el.local === "f")
        .map((el) => textHolder(el, "a chart")),
    );
}

/** A pivot table's source is a range given as two attributes. */
function pivotHolders(wb: Workbook): Holder[] {
  return wb.pkg
    .names()
    .filter((path) =>
      /pivotCacheDefinition\+xml$/.test(wb.pkg.contentType(path) ?? ""),
    )
    .flatMap((path) => {
      const source = child(
        child(wb.pkg.xml(path).root, "cacheSource"),
        "worksheetSource",
      );
      const sheet = source && attr(source, "sheet");
      return source && sheet !== undefined
        ? attrHolder(source, "ref", "a pivot table source", { home: sheet })
        : [];
    });
}

export function holders(wb: Workbook, main: string): Holder[] {
  return [
    ...wb.sheets
      .filter((s) => s.kind === "worksheet")
      .flatMap((s) => worksheetHolders(wb, s, main)),
    ...nameHolders(wb),
    ...chartHolders(wb),
    ...pivotHolders(wb),
  ];
}
