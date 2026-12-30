/** A new tracker file: four tabs with the seed, header style, filter, dropdowns and colour rules (PRD §9). */
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { SEED_SETTINGS } from "@/tracker/settings";
import { MAIN_TITLE, settingsTable } from "@/tracker/tabs";
import type { StandardColumn, StatusMode } from "@/tracker/types";
import { ensureFormatting } from "./formatting";
import { setWidths, styleHeader } from "./look";
import { syncFilterName } from "./move-sheet";
import { OFFICE_REL, XlsxPackage } from "./ooxml/package";
import { formatRange } from "./ooxml/refs";
import { XML_DECLARATION } from "./ooxml/xml";
import { TrackerFile } from "./tracker-file";
import { MAIN_NS } from "./workbook";

const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml";

const WIDTHS: Record<StandardColumn, number> = {
  Company: 24,
  Title: 32,
  Link: 32,
  Status: 28,
  "Added on": 12,
  "Updated on": 12,
  Salary: 16,
  Notes: 48,
};

/** The least a workbook needs: one empty tab and one cell format. */
const BASE: Record<string, string> = {
  "[Content_Types].xml": `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.styles+xml"/></Types>`,
  "_rels/.rels": `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  "xl/workbook.xml": `<workbook xmlns="${MAIN_NS}" xmlns:r="${OFFICE_REL}"><workbookPr/><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="${MAIN_TITLE}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE_REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${OFFICE_REL}/styles" Target="styles.xml"/></Relationships>`,
  "xl/worksheets/sheet1.xml": `<worksheet xmlns="${MAIN_NS}"><sheetViews><sheetView tabSelected="1" workbookViewId="0"/></sheetViews><sheetFormatPr defaultRowHeight="15"/><sheetData/></worksheet>`,
  "xl/styles.xml": `<styleSheet xmlns="${MAIN_NS}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`,
};

async function baseFile(): Promise<Uint8Array> {
  const pkg = XlsxPackage.empty();
  for (const [name, xml] of Object.entries(BASE))
    pkg.setText(name, XML_DECLARATION + xml);
  return pkg.save();
}

export async function newTrackerFile(
  statusMode: StatusMode,
): Promise<Uint8Array<ArrayBuffer>> {
  const file = await TrackerFile.open(await baseFile());
  const { main, wb } = file;
  file.writeTable(main, [[...STANDARD_COLUMNS]]);
  styleHeader(wb, main, STANDARD_COLUMNS.length);
  setWidths(
    main,
    new Map(STANDARD_COLUMNS.map((name, i) => [i, WIDTHS[name]])),
  );
  main.insert(
    main.root.make("autoFilter", {
      ref: formatRange({
        r1: 1,
        c1: 0,
        r2: 1,
        c2: STANDARD_COLUMNS.length - 1,
      }),
    }),
  );
  syncFilterName(wb, main);
  ensureFormatting(file, settingsTable({ statusMode, ...SEED_SETTINGS }));
  return file.save();
}
