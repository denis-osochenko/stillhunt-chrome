/** What a file may not hold, because it could not be kept right (excel HLD §3, X3). */
import { walkReferences } from "./moves";
import { Rewriting, unkept } from "./rewriting";
import type { Sheet } from "./sheet";
import { attr, child } from "./xml";
import type { Workbook } from "./workbook";

/** Throws fileProblem("unkept", what) when the file holds something moveRows or save could not keep right. Reads only. */
export function checkKept(wb: Workbook, main: Sheet, lastJob: number): void {
  const { parts } = wb;
  if (
    parts.related("", "digital-signature/origin").length > 0 ||
    parts.names().some((name) => name.startsWith("_xmlsignatures/"))
  )
    unkept("a digital signature");
  const properties = child(parts.xml(wb.path).root, "workbookPr");
  if (properties && ["1", "true"].includes(attr(properties, "date1904") ?? ""))
    unkept("dates counted from 1904");
  if (parts.related(main.path, "pivotTable").length > 0)
    unkept("a pivot table on the tracker tab");
  const still = {
    sheet: main.title,
    lastJob,
    inserted: 0,
    to: (row: number) => row,
  };
  walkReferences(new Rewriting(wb, still, true));
}
