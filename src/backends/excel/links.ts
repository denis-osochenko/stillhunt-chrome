/**
 * The hyperlink of a main-tab cell whose text is written over (Excel PRD §5):
 * a click in Excel must not lead to an address the cell no longer holds.
 */
import { areaName, parseArea, type Area } from "./refs";
import type { Workbook } from "./workbook";
import {
  children,
  getAttr,
  getRelId,
  removeAttr,
  setAttr,
  type XElement,
} from "./xml";

export interface Rewrite {
  /** 1-based row and 0-based column. */
  row: number;
  col: number;
  before: string;
  after: string;
  /** The cell holds a job's address, so its link is the text, whatever it showed. */
  address: boolean;
}

const WEB_ADDRESS = /^(https?:\/\/|mailto:)\S+$/i;

/** An address as compared with a cell's text: Excel encodes and adds slashes. */
function plain(address: string): string {
  let text = address.trim();
  try {
    text = decodeURI(text);
  } catch {
    // A stray "%": compare as written.
  }
  return text
    .replace(/^mailto:/i, "")
    .replace(/\/+(?=#|$)/, "")
    .toLowerCase();
}

/** The area without one of its cells. */
function without(a: Area, row: number, col: number): Area[] {
  const out: Area[] = [];
  if (a.r1 < row) out.push({ ...a, r2: row - 1 });
  if (a.c1 < col) out.push({ ...a, r1: row, r2: row, c2: col - 1 });
  if (a.c2 > col) out.push({ ...a, r1: row, r2: row, c1: col + 1 });
  if (a.r2 > row) out.push({ ...a, r1: row + 1 });
  return out;
}

const covers = (a: Area, row: number, col: number): boolean =>
  a.r1 <= row && row <= a.r2 && a.c1 <= col && col <= a.c2;

/**
 * Points the cell's link at its new text when that is a web address, and
 * removes it otherwise. A link the text never spelled, such as a company name
 * leading to a posting, stays.
 */
export async function relink(book: Workbook, write: Rewrite): Promise<void> {
  const { row, col, before, after, address } = write;
  if (before === after) return;
  const sheet = book.sheet(book.main);
  const list = sheet.part("hyperlinks");
  if (!list) return;
  const part = book.main.path;
  const rels = await book.pkg.rels(part);
  for (const link of children(list, "hyperlink")) {
    const area = parseArea(getAttr(link, "ref") ?? "");
    if (!area || !covers(area, row, col)) continue;
    const id = getRelId(link);
    const target = rels.find((r) => r.id === id)?.target;
    const location = getAttr(link, "location");
    const spelled = [
      target,
      location,
      target && location && `${target}#${location}`,
    ].some((t) => t !== undefined && plain(t) === plain(before));
    if (!address && !spelled) continue;

    const next: XElement[] = without(area, row, col).map((rest) => {
      const copy = structuredClone(link);
      setAttr(copy, "ref", areaName(rest));
      return copy;
    });
    if (WEB_ADDRESS.test(after)) {
      const own = structuredClone(link);
      setAttr(own, "ref", areaName({ r1: row, r2: row, c1: col, c2: col }));
      for (const name of ["location", "display"]) removeAttr(own, name);
      const added = await book.pkg.addRel(part, "hyperlink", after, true);
      const attr = own.attrs.find(([k]) => k.endsWith(":id"))?.[0];
      if (attr !== undefined) setAttr(own, attr, added);
      else own.attrs.push(["r:id", added]);
      next.push(own);
    }
    list.children.splice(list.children.indexOf(link), 1, ...next);
    // Cells that shared the link still use its relationship.
    if (
      id !== undefined &&
      !children(list, "hyperlink").some((l) => getRelId(l) === id)
    )
      await book.pkg.removeRel(part, id);
    sheet.touch();
  }
  // The schema wants at least one link in the list.
  if (children(list, "hyperlink").length === 0) sheet.drop(list);
}
