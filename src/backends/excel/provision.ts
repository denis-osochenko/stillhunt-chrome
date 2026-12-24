/** The parts of a new workbook, before the tracker's own content goes in. */
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { columnLetter } from "@/tracker/formulas";
import { basicStyles } from "./styles";
import { NS_MAIN, NS_REL, TYPE_SHEET, TYPE_STYLES } from "./workbook";
import { XmlElement, writeXml } from "./xml";
import { Zip } from "./zip";

/** Column widths in characters, so a new tracker is readable as it opens. */
const WIDTHS: Record<string, readonly number[]> = {
  main: [24, 34, 34, 22, 13, 13, 18, 44],
  statuses: [28, 18],
  categories: [18, 12, 52],
  settings: [30, 44],
};
/** The filter covers this many rows from the start; it grows with every new job. */
const FILTER_ROWS = 1000;

/** An empty tab with a frozen first row. */
export function newSheet(tab: string, columns: number): XmlElement {
  const root = new XmlElement("worksheet", { xmlns: NS_MAIN });
  const pane = root.make("pane", {
    ySplit: 1,
    topLeftCell: "A2",
    activePane: "bottomLeft",
    state: "frozen",
  });
  const cols = Array.from({ length: columns }, (_, i) =>
    root.make("col", {
      min: i + 1,
      max: i + 1,
      width: WIDTHS[tab]?.[i] ?? 16,
      customWidth: 1,
    }),
  );
  root.children = [
    root.make("sheetViews", {}, [
      root.make("sheetView", { workbookViewId: 0 }, [
        pane,
        root.make("selection", {
          pane: "bottomLeft",
          activeCell: "A2",
          sqref: "A2",
        }),
      ]),
    ]),
    root.make("sheetFormatPr", { defaultRowHeight: 15 }),
    root.make("cols", {}, cols),
    root.make("sheetData"),
  ];
  return root;
}

const element = (
  name: string,
  attrs: Record<string, string | number>,
  children: XmlElement[] = [],
): XmlElement => {
  const el = new XmlElement(name, attrs);
  el.children = children;
  return el;
};

const PACKAGE = "http://schemas.openxmlformats.org/package/2006";

const relations = (list: [type: string, target: string][]): XmlElement =>
  element(
    "Relationships",
    { xmlns: `${PACKAGE}/relationships` },
    list.map(([type, target], i) =>
      element("Relationship", {
        Id: `rId${i + 1}`,
        Type: `${NS_REL}/${type}`,
        Target: target,
      }),
    ),
  );

function styles(): XmlElement {
  const root = element("styleSheet", { xmlns: NS_MAIN });
  root.children = [
    ...basicStyles(root),
    element("cellStyles", { count: 1 }, [
      element("cellStyle", { name: "Normal", xfId: 0, builtinId: 0 }),
    ]),
  ];
  return root;
}

/** A workbook with one empty "Tracker" tab that has the filter; the header, the side tabs and the rules follow through the same code that opens a file. */
export async function emptyWorkbook(): Promise<Uint8Array> {
  const last = columnLetter(STANDARD_COLUMNS.length - 1);
  const tracker = newSheet("main", STANDARD_COLUMNS.length);
  tracker.children.push(
    tracker.make("autoFilter", { ref: `A1:${last}${FILTER_ROWS}` }),
  );
  const filterName = element("definedName", {
    name: "_xlnm._FilterDatabase",
    localSheetId: 0,
    hidden: 1,
  });
  filterName.setText(`Tracker!$A$1:$${last}$${FILTER_ROWS}`);
  const parts: [string, XmlElement][] = [
    [
      "[Content_Types].xml",
      element("Types", { xmlns: `${PACKAGE}/content-types` }, [
        element("Default", {
          Extension: "rels",
          ContentType:
            "application/vnd.openxmlformats-package.relationships+xml",
        }),
        element("Default", {
          Extension: "xml",
          ContentType: "application/xml",
        }),
        ...(
          [
            [
              "/xl/workbook.xml",
              "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
            ],
            ["/xl/worksheets/sheet1.xml", TYPE_SHEET],
            ["/xl/styles.xml", TYPE_STYLES],
          ] as const
        ).map(([PartName, ContentType]) =>
          element("Override", { PartName, ContentType }),
        ),
      ]),
    ],
    ["_rels/.rels", relations([["officeDocument", "xl/workbook.xml"]])],
    [
      "xl/workbook.xml",
      element("workbook", { xmlns: NS_MAIN, "xmlns:r": NS_REL }, [
        element("bookViews", {}, [element("workbookView", { activeTab: 0 })]),
        element("sheets", {}, [
          element("sheet", { name: "Tracker", sheetId: 1, "r:id": "rId1" }),
        ]),
        element("definedNames", {}, [filterName]),
      ]),
    ],
    [
      "xl/_rels/workbook.xml.rels",
      relations([
        ["worksheet", "worksheets/sheet1.xml"],
        ["styles", "styles.xml"],
      ]),
    ],
    ["xl/worksheets/sheet1.xml", tracker],
    ["xl/styles.xml", styles()],
  ];
  const zip = new Zip();
  for (const [name, root] of parts) await zip.set(name, writeXml(root));
  return zip.toBytes();
}
