// A new tracker (excel HLD §5.5), written by the writer that saves trackers,
// so that the extension reads it as clean and tidy.
import { areaText } from "../ooxml/a1";
import { insertChild } from "../ooxml/sheet-parts";
import { EMPTY_STYLES } from "../ooxml/styles";
import { openWorkbook, type Workbook } from "../ooxml/workbook";
import { element, prefixOf } from "../ooxml/xml";
import { writeZip } from "../ooxml/zip";
import { seededSettings, upsertSetting } from "../ops/settings-ops";
import { MAIN_TITLE } from "../ops/tabs";
import { applyChange, freezeHeader, readDocument } from "./document";
import { planFormat } from "./tracker-format";
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { SEED_LABELS } from "@/tracker/labels";
import { statusesTable } from "@/tracker/tabs";
import type { StatusMode } from "@/tracker/types";

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const RELS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

const rels = (list: [string, string, string][]): string =>
  `${HEAD}<Relationships xmlns="${PACKAGE}/relationships">${list
    .map(
      ([id, type, target]) =>
        `<Relationship Id="${id}" Type="${RELS}/${type}" Target="${target}"/>`,
    )
    .join("")}</Relationships>`;

/** One empty tab and the default styles. */
function blank(): Promise<Uint8Array> {
  const override = (part: string, type: string) =>
    `<Override PartName="/${part}" ContentType="${TYPE}.${type}+xml"/>`;
  const parts: Record<string, string> = {
    "[Content_Types].xml": `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${override("xl/workbook.xml", "sheet.main")}${override("xl/styles.xml", "styles")}${override("xl/worksheets/sheet1.xml", "worksheet")}</Types>`,
    "_rels/.rels": rels([["rId1", "officeDocument", "xl/workbook.xml"]]),
    "xl/workbook.xml": `${HEAD}<workbook xmlns="${MAIN_NS}" xmlns:r="${RELS}"><bookViews><workbookView/></bookViews><sheets><sheet name="${MAIN_TITLE}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": rels([
      ["rId1", "worksheet", "worksheets/sheet1.xml"],
      ["rId2", "styles", "styles.xml"],
    ]),
    "xl/styles.xml": EMPTY_STYLES,
    "xl/worksheets/sheet1.xml": `${HEAD}<worksheet xmlns="${MAIN_NS}" xmlns:r="${RELS}"><sheetData/></worksheet>`,
  };
  const encoder = new TextEncoder();
  return writeZip(
    Object.entries(parts).map(([name, text]) => ({
      name,
      content: encoder.encode(text),
    })),
  );
}

/** Column widths that show a job without dragging, in the standard order. */
const WIDTHS = [22, 30, 30, 22, 12, 12, 14, 40];

function setWidths(wb: Workbook, name: string, widths: number[]): void {
  const sheet = wb.sheet(name);
  const p = prefixOf(sheet.root.name);
  const cols = widths.map((width, i) =>
    element(`${p}col`, { min: i + 1, max: i + 1, width, customWidth: 1 }),
  );
  insertChild(sheet.root, element(`${p}cols`, {}, cols));
  sheet.touch();
}

export async function newWorkbook(statusMode: StatusMode): Promise<Uint8Array> {
  const empty = await openWorkbook(await blank());
  const settings = upsertSetting(
    seededSettings(),
    "Status mode",
    statusMode === "history" ? "History" : "Single",
  );
  const seeded = applyChange(empty, {
    edits: [],
    tables: {
      main: [[...STANDARD_COLUMNS]],
      statuses: statusesTable(SEED_LABELS),
      categories: categoriesTable(SEED_CATEGORIES),
      settings,
    },
  });
  const planned = planFormat(seeded, readDocument(seeded));
  const wb = applyChange(seeded, {
    edits: [],
    tables: { settings: planned.settings },
    format: planned.format,
  });

  const main = wb.sheet(MAIN_TITLE);
  freezeHeader(main);
  setWidths(wb, MAIN_TITLE, WIDTHS);
  setWidths(wb, "Statuses", [22, 16]);
  setWidths(wb, "Categories", [16, 10, 46]);
  setWidths(wb, "Settings", [28, 46]);
  const ref = areaText({
    rows: [1, 1],
    cols: [0, STANDARD_COLUMNS.length - 1],
  });
  insertChild(
    main.root,
    element(`${prefixOf(main.root.name)}autoFilter`, { ref }),
  );
  wb.setFilterName(
    wb.tabs[0] as Workbook["tabs"][number],
    `${MAIN_TITLE}!${ref.replace(/([A-Z]+)(\d+)/g, "$$$1$$$2")}`,
  );
  return wb.toBytes();
}
