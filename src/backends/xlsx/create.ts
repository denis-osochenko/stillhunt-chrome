/** A new .xlsx from a document: the four tabs, the seed, the header style, filter, dropdowns and colour rules. */
import * as ops from "@/backends/ops/table-ops";
import type { TrackerDocument } from "@/backends/ops/table-ops";
import {
  MAIN_TITLE,
  SETTINGS_TITLE,
  STATUSES_TITLE,
} from "@/backends/google-sheets/mapping";
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { TrackerError } from "@/errors";
import {
  REL_OFFICE_DOCUMENT,
  REL_STYLES,
  REL_WORKSHEET,
  CT_WORKSHEET,
} from "./package";
import { openFile } from "./read";
import { NS_MAIN, NS_REL, newWorksheet } from "./worksheet";
import { serializeXml } from "./xml";
import { writeZip } from "./zip";
import { writeFile } from "./write";

const ENCODER = new TextEncoder();
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const CT_WORKBOOK =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
const CT_STYLES =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml";
const REL_PKG = "http://schemas.openxmlformats.org/package/2006/relationships";
const CT_NS = "http://schemas.openxmlformats.org/package/2006/content-types";

/** The tabs of a new tracker, in order: the main tab, then Statuses, Categories and Settings. */
const TABS = [MAIN_TITLE, STATUSES_TITLE, CATEGORIES_TITLE, SETTINGS_TITLE];

const STYLES =
  `${DECL}<styleSheet xmlns="${NS_MAIN}">` +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '<dxfs count="0"/></styleSheet>';

/** The parts of an .xlsx with the four empty tabs: the starting point of a new tracker. */
export function emptyWorkbookBytes(): Uint8Array {
  const parts = new Map<string, Uint8Array>();
  const put = (path: string, xml: string): void => {
    parts.set(path, ENCODER.encode(xml));
  };
  const sheetOverrides = TABS.map(
    (_t, i) =>
      `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="${CT_WORKSHEET}"/>`,
  ).join("");
  put(
    "[Content_Types].xml",
    `${DECL}<Types xmlns="${CT_NS}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${CT_WORKBOOK}"/><Override PartName="/xl/styles.xml" ContentType="${CT_STYLES}"/>${sheetOverrides}</Types>`,
  );
  put(
    "_rels/.rels",
    `${DECL}<Relationships xmlns="${REL_PKG}"><Relationship Id="rId1" Type="${REL_OFFICE_DOCUMENT}" Target="xl/workbook.xml"/></Relationships>`,
  );
  const sheets = TABS.map(
    (t, i) => `<sheet name="${t}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
  ).join("");
  put(
    "xl/workbook.xml",
    `${DECL}<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheets>${sheets}</sheets><calcPr fullCalcOnLoad="1"/></workbook>`,
  );
  const sheetRels = TABS.map(
    (_t, i) =>
      `<Relationship Id="rId${i + 1}" Type="${REL_WORKSHEET}" Target="worksheets/sheet${i + 1}.xml"/>`,
  ).join("");
  put(
    "xl/_rels/workbook.xml.rels",
    `${DECL}<Relationships xmlns="${REL_PKG}">${sheetRels}<Relationship Id="rId${TABS.length + 1}" Type="${REL_STYLES}" Target="styles.xml"/></Relationships>`,
  );
  put("xl/styles.xml", STYLES);
  TABS.forEach((_t, i) =>
    put(`xl/worksheets/sheet${i + 1}.xml`, serializeXml(newWorksheet())),
  );
  return writeZip(parts);
}

/** The new tracker file for `doc`: its tables seeded as a new tracker is (ensureSchema, ensureFormatting). */
export function createFile(doc: TrackerDocument): Uint8Array {
  const seeded: TrackerDocument = {
    ...ops.ensureFormatting(ops.ensureSchema(doc)),
  };
  delete seeded.origin;
  const skeleton = openFile(emptyWorkbookBytes());
  const out = writeFile(skeleton, skeleton.doc, seeded, true);
  if (out === null)
    throw new TrackerError("FileUnsupported", "the new tracker is empty");
  return out;
}
