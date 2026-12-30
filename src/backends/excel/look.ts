/** The look of a tab: header style, frozen first row, column widths. */
import { parseRange } from "./ooxml/refs";
import type { Sheet } from "./ooxml/sheet";
import type { XmlElement } from "./ooxml/xml";
import type { Workbook } from "./workbook";

const HEADER_FILL = "#F1F3F4";

/** Bold grey row 1 with a line under it over `width` columns, frozen. */
export function styleHeader(wb: Workbook, sheet: Sheet, width: number): void {
  const style = wb.styles.header(HEADER_FILL);
  for (let col = 0; col < width; col++) sheet.setStyle(1, col, style);
  const view = sheet.root.first("sheetViews")?.first("sheetView");
  if (view === undefined || view.first("pane") !== undefined) return;
  const pane = view.make("pane", {
    ySplit: 1,
    topLeftCell: "A2",
    activePane: "bottomLeft",
    state: "frozen",
  });
  view.insertInOrder(pane, ["pane", "selection", "pivotSelection", "extLst"]);
  sheet.touch();
}

/** Gives columns a width in characters, where the file does not set one. */
export function setWidths(
  sheet: Sheet,
  widths: ReadonlyMap<number, number>,
): void {
  const cols: XmlElement = sheet.root.first("cols") ?? sheet.root.make("cols");
  let added = false;
  for (const [col, width] of widths) {
    const taken = cols
      .all("col")
      .some(
        (c) => (c.int("min") ?? 0) <= col + 1 && (c.int("max") ?? 0) >= col + 1,
      );
    if (taken) continue;
    const at = cols.children.findIndex(
      (c) => typeof c === "object" && "int" in c && (c.int("min") ?? 0) > col,
    );
    const el = cols.make("col", {
      min: col + 1,
      max: col + 1,
      width,
      customWidth: 1,
    });
    cols.children.splice(at < 0 ? cols.children.length : at, 0, el);
    added = true;
  }
  if (!added) return;
  if (sheet.root.first("cols") === undefined) sheet.insert(cols);
  sheet.touch();
}

/** Whether an area includes a job row of the column. */
export const covers = (sqref: string, col: number): boolean =>
  sqref
    .split(/\s+/)
    .map(parseRange)
    .some((r) => r !== null && r.c1 <= col && r.c2 >= col && r.r2 >= 2);
