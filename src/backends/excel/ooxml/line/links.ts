/** Links and merged cells that belong to one row alone. */
import { mapRefs } from "../formula";
import { cellRef, intersects, MAX_COL, parseArea, type Area } from "../refs";
import type { Workbook } from "../workbook";
import type { Worksheet } from "../worksheet";
import { appendTo, escape, setAttr, type El } from "../xml";
import type { Link, Span } from "./line-data";

const REL_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** The elements of a block whose area lies on the row. */
function onRow(
  sheet: Worksheet,
  block: string,
  row: number,
): { el: El; span: Span }[] {
  return (sheet.frame.child(block)?.children ?? []).flatMap((el) => {
    const area = parseArea(el.attr("ref") ?? "");
    return area &&
      area.top === row &&
      area.bottom === row &&
      area.right <= MAX_COL
      ? [{ el, span: { left: area.left, right: area.right } }]
      : [];
  });
}

export const readMerges = (sheet: Worksheet, row: number): Span[] =>
  onRow(sheet, "mergeCells", row)
    .map((m) => m.span)
    // A merge of one cell is none.
    .filter((s) => s.left < s.right);

export function readLinks(
  wb: Workbook,
  path: string,
  sheet: Worksheet,
  row: number,
): Link[] {
  const rels = new Map(wb.pkg.rels(path).map((r) => [r.id, r]));
  return onRow(sheet, "hyperlinks", row).map(({ el, span }) => {
    const link: Link = { ...span };
    const rel = rels.get(el.nsAttr("id") ?? "");
    if (rel?.external) link.url = rel.target;
    for (const name of ["location", "display", "tooltip"] as const) {
      const value = el.attr(name);
      if (value !== undefined) link[name] = value;
    }
    // A target `#Tab!A1` inside the file is the place itself.
    if (rel && !rel.external && rel.place !== undefined)
      link.location ??= rel.place;
    return link;
  });
}

const areaOf = (row: number, s: Span): Area => ({
  top: row,
  bottom: row,
  left: s.left,
  right: s.right,
});

const refOf = (row: number, s: Span): string =>
  s.left === s.right
    ? cellRef(row, s.left)
    : `${cellRef(row, s.left)}:${cellRef(row, s.right)}`;

/** Appends elements to a block of the frame, leaving out those over a cell it covers already. */
function addTo(
  sheet: Worksheet,
  block: string,
  row: number,
  items: readonly Span[],
  xml: (item: Span, ref: string) => string,
): void {
  const p = sheet.prefix;
  for (const item of items) {
    const el = sheet.frame.child(block);
    const taken = el?.children.some((c) => {
      const area = parseArea(c.attr("ref") ?? "");
      return area !== null && intersects(area, areaOf(row, item));
    });
    if (taken) continue;
    const text = xml(item, refOf(row, item));
    if (el === undefined)
      sheet.insertBlock(block, `<${p}${block}>${text}</${p}${block}>`);
    else sheet.editFrame([appendTo(el, text)]);
    const now = sheet.frame.child(block) as El;
    if (now.attr("count") !== undefined || block === "mergeCells")
      sheet.editFrame([setAttr(now, "count", String(now.children.length))]);
  }
}

export function writeMerges(
  sheet: Worksheet,
  row: number,
  merges: readonly Span[],
): void {
  addTo(
    sheet,
    "mergeCells",
    row,
    merges,
    (_, ref) => `<${sheet.prefix}mergeCell ref="${ref}"/>`,
  );
}

/** A link to a place on its own row goes with the row. */
function moved(
  location: string,
  title: string,
  from: number,
  to: number,
): string {
  return mapRefs(location, (ref, rows) =>
    (ref.sheet === null || ref.sheet.toLowerCase() === title.toLowerCase()) &&
    rows.top === from &&
    rows.bottom === from
      ? { top: to, bottom: to }
      : null,
  );
}

export function writeLinks(
  wb: Workbook,
  path: string,
  sheet: Worksheet,
  row: number,
  links: readonly Link[],
  from: number,
): void {
  const title = wb.tabs.find((t) => t.path === path)?.title ?? "";
  addTo(sheet, "hyperlinks", row, links, (item, ref) => {
    const link = item as Link;
    let attrs = ` ref="${ref}"`;
    if (link.url !== undefined)
      attrs += ` xmlns:r="${REL_NS}" r:id="${wb.pkg.addExternal(path, "hyperlink", link.url)}"`;
    if (link.location !== undefined)
      attrs += ` location="${escape(link.url === undefined ? moved(link.location, title, from, row) : link.location)}"`;
    for (const name of ["display", "tooltip"] as const)
      if (link[name] !== undefined) attrs += ` ${name}="${escape(link[name])}"`;
    return `<${sheet.prefix}hyperlink${attrs}/>`;
  });
}
