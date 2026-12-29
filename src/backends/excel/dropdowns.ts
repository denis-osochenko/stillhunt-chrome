/**
 * Our dropdowns: whether one is in place and putting it there (excel LLD §4).
 * Each is about one column; rows are intervals [top, bottom].
 */
import { columnLetter } from "@/tracker/formulas";
import { areaOf, sqrefParts } from "./areas";
import { MAX_ROW } from "./ooxml/formula-tokens";
import { formatRange } from "./ooxml/refs";
import type { Sheet } from "./ooxml/sheet";
import {
  attr,
  child,
  childrenOf,
  descendants,
  make,
  setAttr,
  setText,
  textOf,
  type XmlElement,
} from "./ooxml/xml";

type Rows = [number, number][];

function union(rows: Rows): Rows {
  const out: Rows = [];
  for (const [top, bottom] of [...rows].sort((a, b) => a[0] - b[0])) {
    const last = out.at(-1);
    if (last && top <= last[1] + 1) last[1] = Math.max(last[1], bottom);
    else out.push([top, bottom]);
  }
  return out;
}

/** The data rows of column `col` that `refs` cover. */
function rowsIn(refs: string[], col: number): Rows {
  return union(
    refs.flatMap((ref): Rows => {
      const area = areaOf(ref);
      if (!area || area.left > col || area.right < col || area.bottom < 2)
        return [];
      return [[Math.max(2, area.top), area.bottom]];
    }),
  );
}

function without(taken: Rows): Rows {
  const out: Rows = [];
  let next = 2;
  for (const [top, bottom] of taken) {
    if (top > next) out.push([next, top - 1]);
    next = bottom + 1;
  }
  if (next <= MAX_ROW) out.push([next, MAX_ROW]);
  return out;
}

export interface Dropdown {
  sheet: Sheet;
  col: number;
  /** The tab whose column A is suggested. */
  source: Sheet;
  sourceTitle: string;
  on: boolean;
}

/** The first and last row of a source in column A of `title`, or null. */
function sourceRows(validation: XmlElement, title: string) {
  const formula = child(validation, "formula1");
  const text = formula && textOf(child(formula, "f") ?? formula).trim();
  const m = /^=?'?(.+?)'?!\$?A(?:\$?(\d+))?:\$?A(?:\$?(\d+))?$/i.exec(
    text ?? "",
  );
  return m && m[1]?.toLowerCase() === title.toLowerCase()
    ? { from: Number(m[2]), to: Number(m[3]) }
    : null;
}

const isOn = (el: XmlElement, name: string) =>
  ["1", "true"].includes(attr(el, name) ?? "");

function lastRow(sheet: Sheet): number {
  const rows = sheet.values();
  let last = rows.length;
  while (last > 2 && String(rows[last - 1]?.[0] ?? "").trim() === "") last--;
  return Math.max(2, last);
}

/**
 * Every dropdown of the sheet with the list that holds it. Excel moves one
 * whose source is another tab, as ours are, to an x14 element in extLst, which
 * has its cells and its source in child elements.
 */
function validationsOf(sheet: Sheet): { list: XmlElement; el: XmlElement }[] {
  const root = sheet.peek();
  const plain = child(root, "dataValidations");
  const ext = child(root, "extLst");
  return [
    ...(plain ? [plain] : []),
    ...(ext ? descendants(ext, "dataValidations") : []),
  ].flatMap((list) =>
    childrenOf(list, "dataValidation").map((el) => ({ list, el })),
  );
}

const refsOf = (el: XmlElement): string[] => {
  const sqref = child(el, "sqref");
  return sqrefParts(sqref ? textOf(sqref) : el);
};

function setRefs(el: XmlElement, refs: string[]): void {
  const sqref = child(el, "sqref");
  if (sqref) setText(sqref, refs.join(" "));
  else setAttr(el, "sqref", refs.join(" "));
}

/** Drops `gone` from the child elements of `parent`; answers whether none is left. */
function dropChild(parent: XmlElement, gone: XmlElement): boolean {
  parent.children = parent.children.filter((node) => node !== gone);
  return childrenOf(parent).length === 0;
}

/** Sets the counts, and drops lists without a dropdown: Excel does not open those. */
function closeLists(root: XmlElement): void {
  const left = (list: XmlElement) => {
    const count = childrenOf(list, "dataValidation").length;
    if (count > 0) setAttr(list, "count", String(count));
    return count > 0;
  };
  const plain = child(root, "dataValidations");
  if (plain && !left(plain)) dropChild(root, plain);
  const extLst = child(root, "extLst");
  if (!extLst) return;
  for (const ext of childrenOf(extLst))
    for (const list of childrenOf(ext, "dataValidations"))
      if (!left(list) && dropChild(ext, list) && dropChild(extLst, ext))
        dropChild(root, extLst);
}

/**
 * The rows our dropdown should cover, and what is there. A dropdown is ours
 * when its source is that column; every other one is the user's and is never
 * covered.
 */
function dropdownState(d: Dropdown) {
  const ours: { list: XmlElement; el: XmlElement }[] = [];
  const users: string[] = [];
  for (const found of validationsOf(d.sheet)) {
    const refs = refsOf(found.el);
    if (!sourceRows(found.el, d.sourceTitle)) users.push(...refs);
    else if (rowsIn(refs, d.col).length > 0) ours.push(found);
  }
  const taken = rowsIn(users, d.col);
  // The user's own dropdown holds the column: ours is neither added nor changed.
  const theirs = d.on && taken[0]?.[0] === 2;
  return { ours, theirs, wanted: d.on ? without(taken) : [] };
}

const sourceFormula = (d: Dropdown) => {
  const { title } = d.source;
  const name = /^[A-Za-z_]\w*$/.test(title)
    ? title
    : `'${title.replace(/'/g, "''")}'`;
  return `${name}!$A$2:$A$${lastRow(d.source)}`;
};

export function dropdownInPlace(d: Dropdown): boolean {
  const { ours, theirs, wanted } = dropdownState(d);
  if (theirs) return true;
  const covered = rowsIn(
    ours.flatMap(({ el }) => refsOf(el)),
    d.col,
  );
  if (String(covered) !== String(wanted)) return false;
  if (ours.length === 0) return true;
  const to = lastRow(d.source);
  return ours.every(({ el }) => {
    const source = sourceRows(el, d.sourceTitle);
    return (
      source?.from === 2 &&
      source.to === to &&
      attr(el, "type") === "list" &&
      !isOn(el, "showErrorMessage") &&
      !isOn(el, "showDropDown")
    );
  });
}

/** Puts one plain dropdown in the place of all of ours. */
export function putDropdown(d: Dropdown): void {
  const { ours, wanted } = dropdownState(d);
  const root = d.sheet.root();
  const column = columnLetter(d.col);
  for (const { list, el } of ours) {
    const kept = refsOf(el).flatMap((ref) => {
      const area = areaOf(ref);
      if (!area || area.left > d.col || area.right < d.col) return [ref];
      const rest: string[] = [];
      if (area.left < d.col)
        rest.push(formatRange({ ...area, right: d.col - 1 }));
      if (area.right > d.col)
        rest.push(formatRange({ ...area, left: d.col + 1 }));
      return rest;
    });
    if (kept.length > 0) setRefs(el, kept);
    else dropChild(list, el);
  }
  if (wanted.length > 0) {
    const list = d.sheet.section("dataValidations");
    const el = make(list, "dataValidation", {
      type: "list",
      allowBlank: "1",
      sqref: wanted
        .map(([top, bottom]) =>
          top === bottom
            ? `${column}${top}`
            : `${column}${top}:${column}${bottom}`,
        )
        .join(" "),
    });
    const formula = make(list, "formula1");
    setText(formula, sourceFormula(d));
    el.children.push(formula);
    list.children.push(el);
  }
  closeLists(root);
}
