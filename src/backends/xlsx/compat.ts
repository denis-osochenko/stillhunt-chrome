// Whether a file holds something that a save or a sort could not keep right (Excel HLD §7). Decided on every read.
import { parseArea } from "./a1";
import { formulaRefs } from "./formula-refs";
import { moveReferences, partsOf } from "./row-moves";
import { FIRST_JOB, RowMap } from "./row-map";
import type { Sheet } from "./sheet";
import { sameName, type Workbook } from "./workbook";
import { attr, child, childrenOf } from "./xml";

/** Names the first thing that cannot be kept, to fit "contains …"; null: the file is fine. `last`: the last job row. */
export function incompatibility(
  book: Workbook,
  main: Sheet,
  last: number,
): string | null {
  return (
    inPackage(book) ??
    onMainTab(book, main, last) ??
    inReferences(book, main, last)
  );
}

function inPackage(book: Workbook): string | null {
  const parts = book.pkg.parts().map((p) => p.toLowerCase());
  const has = (words: string): boolean => parts.some((p) => p.includes(words));
  if (
    has("/_xmlsignatures/") ||
    book.pkg.rels("/").some((r) => r.type === "origin")
  )
    return "a digital signature";
  if (
    has("vbaproject") ||
    has("/macrosheets/") ||
    /macroenabled/i.test(book.pkg.contentType(book.part) ?? "")
  )
    return "macros";
  if (has("/revisions/")) return "tracked changes of a shared workbook";
  if (has("volatiledependencies")) return "real-time data";
  return null;
}

function onMainTab(book: Workbook, main: Sheet, last: number): string | null {
  const root = main.root;
  const tab = `the “${main.name}” tab`;
  /** The rows of an area that are jobs. */
  const jobRows = (ref: string | undefined): number => {
    const a = parseArea(ref ?? "");
    if (a === null) return 0;
    return Math.min(a.r2, last) - Math.max(a.r1, FIRST_JOB) + 1;
  };
  const several = (ref: string | undefined): boolean => {
    const a = parseArea(ref ?? "");
    return a !== null && a.r1 !== a.r2 && jobRows(ref) > 0;
  };

  for (const list of childrenOf(root, "mergeCells"))
    if (childrenOf(list, "mergeCell").some((c) => several(attr(c, "ref"))))
      return "cells merged across jobs";
  for (const f of main.formulas()) {
    const type = attr(f.el, "t");
    if (type === "dataTable") return `a what-if data table on ${tab}`;
    if (type === "array" && several(attr(f.el, "ref")))
      return "an array formula across jobs";
  }
  if (child(root, "scenarios")) return `what-if scenarios on ${tab}`;
  const filter = child(root, "autoFilter");
  if (filter && jobRows(attr(filter, "ref")) > 0)
    if (parseArea(attr(filter, "ref") ?? "")?.r1 !== 1)
      return "a filter that starts below the header";
  if (partsOf(book, main.part, "pivotTable").length > 0)
    return `a pivot table on ${tab}`;
  if (partsOf(book, main.part, "tableSingleCells").length > 0)
    return `cells linked to XML data on ${tab}`;
  if (partsOf(book, main.part, "queryTable").length > 0)
    return `data from an external query on ${tab}`;
  for (const part of partsOf(book, main.part, "table")) {
    const table = book.pkg.xml(part)?.root;
    if (!table) continue;
    if (partsOf(book, part, "queryTable").length > 0)
      return `data from an external query on ${tab}`;
    const ref = attr(table, "ref");
    if (parseArea(ref ?? "")?.r1 !== 1) {
      if (jobRows(ref) > 0) return "a table that starts below the header";
      continue;
    }
    if (attr(table, "headerRowCount") === "0")
      return "a table without a header";
    if (Number(attr(table, "totalsRowCount") ?? "0") > 0)
      return "a table with a total row";
  }
  return linkedControl(book, main, last);
}

/** Form controls keep the cell they are linked to in several places at once, so theirs are never rewritten. */
function linkedControl(
  book: Workbook,
  main: Sheet,
  last: number,
): string | null {
  const linked = (formula: string, home: string): boolean =>
    formulaRefs(formula).some(
      (r) =>
        sameName(r.sheet ?? home, main.name) &&
        (r.area.r1 ?? MAX) <= last &&
        (r.area.r2 ?? 0) >= FIRST_JOB,
    );
  for (const tab of book.tabs()) {
    const links = [
      ...partsOf(book, tab.part, "ctrlProp").flatMap((p) =>
        (book.pkg.xml(p)?.root.attrs ?? [])
          .filter((a) => /^fmla(Link|Range|Txbx|Group)$/.test(a.name))
          .map((a) => a.value),
      ),
      ...partsOf(book, tab.part, "vmlDrawing").flatMap((p) =>
        [
          ...(book.pkg.text(p) ?? "").matchAll(
            /<x:Fmla(?:Link|Range|Txbx|Group)>([^<]*)</g,
          ),
        ].map((m) => m[1] ?? ""),
      ),
    ];
    if (links.some((f) => linked(f, tab.name)))
      return "a form control linked to a job's cell";
  }
  return null;
}
const MAX = Number.MAX_SAFE_INTEGER;

function inReferences(
  book: Workbook,
  main: Sheet,
  last: number,
): string | null {
  let found: string | null = null;
  moveReferences(book, main, new RowMap(last), (what) => (found ??= what));
  return found;
}
