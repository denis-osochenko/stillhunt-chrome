// The filter buttons of a header row.
import { parseArea } from "./a1";
import type { Sheet } from "./sheet";
import type { Workbook } from "./workbook";
import { setAttr } from "./xml";
import { ensureChild, WORKSHEET_ORDER } from "./xml-order";

/** Puts filter buttons on the first row of `area` ("A1:H2"). Excel also wants the area as a hidden name. */
export function setFilter(book: Workbook, sheet: Sheet, area: string): void {
  if (parseArea(area) === null) throw new Error(`Not an area: ${area}`);
  setAttr(ensureChild(sheet.root, "autoFilter", WORKSHEET_ORDER), "ref", area);
  sheet.touch();
  const fixed = area.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2");
  book.addSheetName(
    "_xlnm._FilterDatabase",
    sheet,
    `'${sheet.name.replaceAll("'", "''")}'!${fixed}`,
  );
}
