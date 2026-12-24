// The children of a worksheet besides its rows, in the order the schema wants.
import {
  element,
  elements,
  localName,
  prefixOf,
  setAttr,
  type XmlElement,
} from "./xml";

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
];

const rank = (name: string): number => WORKSHEET_ORDER.indexOf(localName(name));

/** Gives a self-closing element an end tag, so that it can take children. */
export function opened(e: XmlElement): XmlElement {
  if (e.close === "") {
    e.open = e.open.replace(/\s*\/>$/, ">");
    e.close = `</${e.name}>`;
  }
  return e;
}

/** Puts a child of `root` after those that precede it in the schema. */
export function insertChild(root: XmlElement, node: XmlElement): XmlElement {
  const own = rank(node.name);
  const at = root.children.findIndex(
    (c) => typeof c !== "string" && rank(c.name) > own,
  );
  opened(root).children.splice(at < 0 ? root.children.length : at, 0, node);
  return node;
}

export function ensureChild(root: XmlElement, name: string): XmlElement {
  return (
    elements(root, name)[0] ??
    insertChild(root, element(`${prefixOf(root.name)}${name}`))
  );
}

export function removeChild(parent: XmlElement, node: XmlElement): void {
  parent.children = parent.children.filter((c) => c !== node);
}

/** After items were removed: keeps `count` right and drops an empty list. */
export function tidyList(root: XmlElement, list: XmlElement): void {
  const n = elements(list).length;
  if (n === 0) removeChild(root, list);
  else if (/\scount\s*=/.test(list.open)) setAttr(list, "count", n);
}
