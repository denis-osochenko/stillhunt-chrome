// The element order the spreadsheet schema demands: Excel calls a file damaged when a new element is out of place.
import { child, isElement, localName, make, type XmlElement } from "./xml";

export const WORKSHEET_ORDER = [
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
] as const;

export const WORKBOOK_ORDER = [
  "fileVersion",
  "fileSharing",
  "workbookPr",
  "workbookProtection",
  "bookViews",
  "sheets",
  "functionGroups",
  "externalReferences",
  "definedNames",
  "calcPr",
  "oleSize",
  "customWorkbookViews",
  "pivotCaches",
  "smartTagPr",
  "smartTagTypes",
  "webPublishing",
  "fileRecoveryPr",
  "webPublishObjects",
  "extLst",
] as const;

export const STYLES_ORDER = [
  "numFmts",
  "fonts",
  "fills",
  "borders",
  "cellStyleXfs",
  "cellXfs",
  "cellStyles",
  "dxfs",
  "tableStyles",
  "colors",
  "extLst",
] as const;

/** Puts `el` before the first child that must come after it. */
export function insertInOrder(
  parent: XmlElement,
  el: XmlElement,
  order: readonly string[],
): void {
  const rank = (e: XmlElement): number => order.indexOf(localName(e.name));
  const mine = rank(el);
  const at = parent.children.findIndex((n) => isElement(n) && rank(n) > mine);
  parent.children.splice(at === -1 ? parent.children.length : at, 0, el);
}

/** The child `local`, added in its place when it is missing. */
export function ensureChild(
  parent: XmlElement,
  local: string,
  order: readonly string[],
  attrs?: Record<string, string>,
): XmlElement {
  const found = child(parent, local);
  if (found !== undefined) return found;
  const el = make(parent, local, attrs);
  insertInOrder(parent, el, order);
  return el;
}

/** Takes an element out of its parent. */
export function removeChild(parent: XmlElement, el: XmlElement): void {
  parent.children = parent.children.filter((n) => n !== el);
}
