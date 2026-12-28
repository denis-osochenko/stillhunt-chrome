/** The look of a tab made here: a frozen header row and even columns, as Google Sheets gives them (excel LLD §8.3). */
import { cellRef } from "./ooxml/refs";

export const HEADER_FILL = "#F1F3F4";
const NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const WIDTH = 14;

export interface TabLook {
  /** Style of a column by its number. */
  styles?: ReadonlyMap<number, number>;
  selected?: boolean;
  /** A filter over the header row. */
  filter?: boolean;
}

/** An empty tab of `width` columns. */
export function blankTab(width: number, look: TabLook = {}): string {
  const cols = Array.from({ length: width }, (_, i) => {
    const style = look.styles?.get(i + 1);
    return `<col min="${i + 1}" max="${i + 1}" width="${WIDTH}" customWidth="1"${style ? ` style="${style}"` : ""}/>`;
  }).join("");
  const last = cellRef(1, width);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="${NS}" xmlns:r="${RELS}"><dimension ref="A1:${last}"/><sheetViews><sheetView${look.selected ? ' tabSelected="1"' : ""} workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData></sheetData>${look.filter ? `<autoFilter ref="A1:${last}"/>` : ""}</worksheet>`;
}
