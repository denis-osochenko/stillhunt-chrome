/**
 * The order of the children of a worksheet and the placing of new children in it
 * (ECMA-376 §18.3.1.99): a new element goes where its schema order puts it.
 */
import {
  child as childOf,
  element,
  isElement,
  localName,
  prefixOf,
  type XmlElement,
} from "../container/xml";

/** Order of the children of a worksheet (ECMA-376 §18.3.1.99). */
export const SHEET_ORDER = [
  "sheetPr",
  "dimension",
  "sheetViews",
  "sheetFormatPr",
  "cols",
  "sheetData",
  "sheetCalcPr",
  "sheetProtection",
  "protectedRanges",
  "scenarios",
  "autoFilter",
  "sortState",
  "dataConsolidate",
  "customSheetViews",
  "mergeCells",
  "phoneticPr",
  "conditionalFormatting",
  "dataValidations",
  "hyperlinks",
  "printOptions",
  "pageMargins",
  "pageSetup",
  "headerFooter",
  "rowBreaks",
  "colBreaks",
  "customProperties",
  "cellWatches",
  "ignoredErrors",
  "smartTags",
  "drawing",
  "legacyDrawing",
  "legacyDrawingHF",
  "drawingHF",
  "picture",
  "oleObjects",
  "controls",
  "webPublishItems",
  "tableParts",
  "extLst",
];

/**
 * Puts `el` into `parent` at its place in `order`, after any child of the same
 * rank. Children that are not in `order` are skipped over.
 */
export function insertInOrder(
  parent: XmlElement,
  order: readonly string[],
  el: XmlElement,
): void {
  const rank = order.indexOf(localName(el.name));
  const at =
    rank < 0
      ? -1
      : parent.children.findIndex(
          (n) => isElement(n) && order.indexOf(localName(n.name)) > rank,
        );
  if (at < 0) parent.children.push(el);
  else parent.children.splice(at, 0, el);
}

/** The child of `parent` named `local`, created at its place in `order` when missing. */
export function ensureIn(
  parent: XmlElement,
  order: readonly string[],
  local: string,
): XmlElement {
  const existing = childOf(parent, local);
  if (existing) return existing;
  const el = element(prefixOf(parent.name) + local);
  insertInOrder(parent, order, el);
  return el;
}
