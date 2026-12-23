/** Worksheet XML: the child order of a sheet, and the sheet a new tab starts from. */
import { newDoc, newElement, type XmlDoc, type XmlElement } from "./xml";

export const NS_MAIN =
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
export const NS_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** The child sequence of a worksheet (ECMA-376 §18.3.1.99). */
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
  "picture",
  "oleObjects",
  "controls",
  "webPublishItems",
  "tableParts",
  "extLst",
];

/** A worksheet with an empty sheetData and the header row frozen, as the tracker's tabs are. */
export function newWorksheet(): XmlDoc {
  const root = newElement(
    "worksheet",
    { xmlns: NS_MAIN, "xmlns:r": NS_REL },
    [],
  );
  const views = newElement("sheetViews", {}, [
    newElement("sheetView", { workbookViewId: "0" }, [
      newElement("pane", {
        ySplit: "1",
        topLeftCell: "A2",
        activePane: "bottomLeft",
        state: "frozen",
      }),
      newElement("selection", {
        pane: "bottomLeft",
        activeCell: "A2",
        sqref: "A2",
      }),
    ]),
  ]);
  root.children.push(views, newElement("sheetData"));
  views.parent = root;
  (root.children[1] as XmlElement).parent = root;
  root.selfClosing = false;
  return newDoc(root);
}
