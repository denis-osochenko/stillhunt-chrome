/** The file of a new tracker (Excel storage PRD §9). */
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { SEED_SETTINGS } from "@/tracker/settings";
import { MAIN_TITLE } from "@/tracker/tab-titles";
import { settingsTable } from "@/tracker/tabs";
import type { StandardColumn, StatusMode } from "@/tracker/types";
import { ensureSchema } from "../ops/table-ops";
import { dress } from "./side-tabs";
import { Workbook } from "./workbook";
import { Book } from "./xlsx/book";
import { CONTENT_TYPES, Package, TRANSITIONAL } from "./xlsx/package";
import { cellName } from "./xlsx/refs";
import { SHEET_ORDER } from "./xlsx/sheet-order";

const OFFICE = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";

const EMPTY: Record<string, string> = {
  [CONTENT_TYPES]: `<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${OFFICE}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${OFFICE}.worksheet+xml"/></Types>`,
  "_rels/.rels": `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${TRANSITIONAL.relationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  "xl/workbook.xml": `<workbook xmlns="${TRANSITIONAL.spreadsheet}" xmlns:r="${TRANSITIONAL.relationships}"><bookViews><workbookView/></bookViews><sheets><sheet name="${MAIN_TITLE}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
  "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${TRANSITIONAL.relationships}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`,
  "xl/worksheets/sheet1.xml": `<worksheet xmlns="${TRANSITIONAL.spreadsheet}"><sheetData/></worksheet>`,
};

const WIDTHS: Record<StandardColumn, number> = {
  Company: 24,
  Title: 34,
  Link: 30,
  Status: 22,
  "Added on": 12,
  "Updated on": 12,
  Salary: 18,
  Notes: 50,
};

export async function newWorkbook(mode: StatusMode): Promise<Uint8Array> {
  const book = new Book(Package.create(EMPTY));
  const { part } = book.main;
  const sheet = book.pkg.edit(part);
  const plain = book.styles.asDate(0);
  dress(
    sheet,
    STANDARD_COLUMNS.map((c) => ({
      width: WIDTHS[c],
      ...(c === "Added on" || c === "Updated on" ? { style: plain } : {}),
    })),
  );
  const last = cellName(1, STANDARD_COLUMNS.length);
  sheet.put(sheet.make("autoFilter", { ref: `A1:${last}` }), SHEET_ORDER);
  // Excel keeps the range of a filter under this hidden name too.
  const root = book.pkg.edit(book.part);
  const names = root.make("definedNames");
  const name = root.make("definedName", {
    name: "_xlnm._FilterDatabase",
    localSheetId: 0,
    hidden: 1,
  });
  name.text = `${MAIN_TITLE}!$A$1:${last.replace(/([A-Z]+)(\d+)/, "$$$1$$$2")}`;
  names.children.push(name);
  root.children.push(names);
  const workbook = Workbook.of(book);
  const next = ensureSchema(workbook.doc);
  next.tables.settings = settingsTable({ statusMode: mode, ...SEED_SETTINGS });
  workbook.writeTables(next);
  workbook.tidy(true);
  return workbook.bytes();
}
