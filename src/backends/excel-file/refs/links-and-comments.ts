/**
 * Links and notes of the workbook (excel HLD §4.1): hyperlinks of every tab, and
 * the comments, threaded comments and VML drawing of the main tab.
 */
import { formatCell, formatRange, parseCell } from "./a1";
import { PartialRefError, mapFormula, type RefScope } from "./formula-refs";
import type { RowMap } from "./row-map";
import type { Sheet } from "../book/sheet";
import type { Package } from "../container/package";
import {
  XmlError,
  attr,
  child,
  childrenOf,
  descendants,
  localName,
  textOf,
  type XmlDocument,
  type XmlElement,
} from "../container/xml";
import { unsupported } from "../errors";
import { relId } from "../book/hyperlinks";
import {
  type Ctx,
  mapping,
  readRange,
  setAttrIfChanged,
  setTextIfChanged,
} from "./plan";

function lastSegment(type: string): string {
  return type.slice(type.lastIndexOf("/") + 1);
}

/** Hyperlinks of a tab: a location moves like a formula; on the main tab a range moves with its rows. */
export function planLinks(ctx: Ctx, sheet: Sheet): void {
  const hyperlinks = child(sheet.root, "hyperlinks");
  if (!hyperlinks) return;
  const scope: RefScope = {
    main: ctx.main.title,
    home: sheet.title,
    tabs: ctx.tabs,
  };
  const isMain = sheet.part === ctx.main.part;
  for (const h of childrenOf(hyperlinks, "hyperlink")) {
    const ref = attr(h, "ref") ?? "";
    const location = attr(h, "location");
    // A link with a relationship is a web address: its location is a fragment, not a cell.
    if (location !== undefined && relId(h) === undefined) {
      const addr = formatCell(readRange(ref).from);
      const next = mapping(() => locationText(location, scope, ctx.map), {
        partial: `a formula in ${sheet.title}!${addr} that uses only some of the job rows`,
      });
      setAttrIfChanged(ctx, sheet.part, h, "location", next);
    }
    if (isMain && ref !== "") planLinkRef(ctx, sheet, hyperlinks, h, ref);
  }
}

/** A location typed by hand may not tokenise (`O'Brien!A1`): then it is left as it is (excel HLD §4.1). */
function locationText(location: string, scope: RefScope, map: RowMap): string {
  try {
    return mapFormula(location, scope, map);
  } catch (e) {
    if (e instanceof PartialRefError) throw e;
    return location;
  }
}

/** A link over several runs of rows becomes one link element per run. */
function planLinkRef(
  ctx: Ctx,
  sheet: Sheet,
  hyperlinks: XmlElement,
  h: XmlElement,
  ref: string,
): void {
  const r = readRange(ref);
  const runs = ctx.map.spans(r.from.row, r.to.row);
  const refs = runs.map((run) =>
    formatRange({
      from: { row: run.from, col: r.from.col },
      to: { row: run.to, col: r.to.col },
    }),
  );
  const [first, ...rest] = refs;
  if (first === undefined || (first === ref && rest.length === 0)) return;
  ctx.push(() => {
    h.attrs = h.attrs.map(([n, v]) =>
      n === "ref" ? [n, `"${first}"`] : [n, v],
    );
    const at = hyperlinks.children.indexOf(h);
    const clones = rest.map((next): XmlElement => ({
      name: h.name,
      attrs: h.attrs.map(([n, v]) => (n === "ref" ? [n, `"${next}"`] : [n, v])),
      children: [],
    }));
    hyperlinks.children.splice(at + 1, 0, ...clones);
  }, sheet.part);
}

/** Comments, threaded comments and the VML drawing of the main tab (excel HLD §4.1). */
export function planNotes(ctx: Ctx, pkg: Package): void {
  const main = ctx.main;
  const rels = pkg
    .rels(main.part)
    .filter((r) => !r.external && pkg.has(r.target));
  const hasNotes = rels.some((r) => {
    const kind = lastSegment(r.type);
    return kind === "comments" || kind === "threadedComment";
  });
  for (const rel of rels) {
    const kind = lastSegment(rel.type);
    if (kind === "comments" || kind === "threadedComment") {
      const name = kind === "comments" ? "comment" : "threadedComment";
      for (const el of descendants(pkg.xml(rel.target).root, name)) {
        moveCellRef(ctx, rel.target, el);
      }
    }
  }
  const legacy = child(main.root, "legacyDrawing");
  const hasControls = descendants(main.root, "controls").length > 0;
  const idName = legacy?.attrs.find(([n]) => localName(n) === "id")?.[0];
  const vmlId =
    legacy && idName !== undefined ? attr(legacy, idName) : undefined;
  const vml = rels.find((r) => r.id === vmlId);
  if (!vml) return;
  const doc = readVml(pkg, vml.target, hasNotes || hasControls);
  if (!doc) return;
  for (const cd of descendants(doc.root, "ClientData")) {
    planClientData(ctx, vml.target, cd);
  }
}

/** The VML drawing; one that does not parse is refused when the tab has notes or controls in it. */
function readVml(
  pkg: Package,
  part: string,
  needed: boolean,
): XmlDocument | undefined {
  try {
    return pkg.xml(part);
  } catch (e) {
    if (!(e instanceof XmlError)) throw e;
    if (needed) throw unsupported("a drawing it can't read");
    return undefined;
  }
}

/** A cell reference (`ref`) of a comment: the row moves, the column stays. */
function moveCellRef(ctx: Ctx, part: string, el: XmlElement): void {
  const ref = attr(el, "ref");
  const pos = ref === undefined ? undefined : parseCell(ref);
  if (!pos) return;
  const next = formatCell({ row: ctx.map.row(pos.row), col: pos.col });
  setAttrIfChanged(ctx, part, el, "ref", next);
}

/**
 * A VML shape anchored to a row: `x:Row` is 0-based, and the rows of `x:Anchor`
 * (the 3rd and 7th of its eight numbers) shift by the same change.
 */
function planClientData(ctx: Ctx, part: string, cd: XmlElement): void {
  const rowEl = child(cd, "Row");
  if (!rowEl) return;
  const row0 = Number(textOf(rowEl).trim());
  if (!Number.isInteger(row0) || row0 < 0) {
    throw unsupported("a drawing it can't read");
  }
  // An anchor that cannot be read is refused on every load, whether or not rows move.
  const anchorEl = child(cd, "Anchor");
  const parts = anchorEl ? readAnchor(anchorEl) : undefined;
  const delta = ctx.map.row(row0 + 1) - 1 - row0;
  if (delta === 0) return;
  setTextIfChanged(ctx, part, rowEl, String(row0 + delta));
  if (!anchorEl || !parts) return;
  const top = Number((parts[2] ?? "").trim());
  // A box dragged above the first row would be damage to Excel: it stops at row 0.
  const shift = top + delta < 0 ? -top : delta;
  for (const i of [2, 6]) {
    const seg = parts[i] ?? "";
    const n = Number(seg.trim());
    parts[i] = seg.replace(/-?\d+/, String(n + shift));
  }
  setTextIfChanged(ctx, part, anchorEl, parts.join(","));
}

/** The eight numbers of a VML anchor, whose 3rd and 7th numbers are rows; anything else is refused. */
function readAnchor(el: XmlElement): string[] {
  const parts = textOf(el).split(",");
  if (parts.length !== 8) throw unsupported("a drawing it can't read");
  for (const i of [2, 6]) {
    if (!Number.isInteger(Number((parts[i] ?? "").trim()))) {
      throw unsupported("a drawing it can't read");
    }
  }
  return parts;
}
