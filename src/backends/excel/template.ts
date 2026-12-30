/** A new tracker file (excel LLD §8.3): the parts every workbook has, then the same path as any file. */
import { PRODUCT_NAME } from "@/config";
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { seedDetailsTable } from "@/tracker/details";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import type { StatusMode } from "@/tracker/types";
import { DATE_COLUMNS } from "../ops/table-ops";
import { MAIN_TITLE } from "../ops/tabs";
import { Book, DATE_FORMAT } from "./book";
import { blankTab } from "./new-tab";
import { cellRef } from "./ooxml/refs";
import { Package } from "./ooxml/package";
import { EMPTY_STYLES, Styles } from "./ooxml/styles";
import { tidy } from "./tidy";

const HEAD = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n`;
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const TYPE = "application/vnd.openxmlformats-officedocument";

const CONTENT_TYPES = `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${TYPE}.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${TYPE}.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${TYPE}.spreadsheetml.styles+xml"/><Override PartName="/xl/theme/theme1.xml" ContentType="${TYPE}.theme+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="${TYPE}.extended-properties+xml"/></Types>`;

const PACKAGE_RELS = `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="${PACKAGE}/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="${OFFICE}/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;

const WORKBOOK_RELS = `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="rId1" Type="${OFFICE}/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${OFFICE}/relationships/styles" Target="styles.xml"/><Relationship Id="rId3" Type="${OFFICE}/relationships/theme" Target="theme/theme1.xml"/></Relationships>`;

const APP = `${HEAD}<Properties xmlns="${OFFICE}/extended-properties"><Application>${PRODUCT_NAME}</Application></Properties>`;

const core = (now: Date): string => {
  const at = `${now.toISOString().slice(0, 19)}Z`;
  return `${HEAD}<cp:coreProperties xmlns:cp="${PACKAGE}/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>${PRODUCT_NAME}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${at}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${at}</dcterms:modified></cp:coreProperties>`;
};

const COLORS = [
  ["dk1", `<a:sysClr val="windowText" lastClr="000000"/>`],
  ["lt1", `<a:sysClr val="window" lastClr="FFFFFF"/>`],
  ["dk2", `<a:srgbClr val="44546A"/>`],
  ["lt2", `<a:srgbClr val="E7E6E6"/>`],
  ["accent1", `<a:srgbClr val="4472C4"/>`],
  ["accent2", `<a:srgbClr val="ED7D31"/>`],
  ["accent3", `<a:srgbClr val="A5A5A5"/>`],
  ["accent4", `<a:srgbClr val="FFC000"/>`],
  ["accent5", `<a:srgbClr val="5B9BD5"/>`],
  ["accent6", `<a:srgbClr val="70AD47"/>`],
  ["hlink", `<a:srgbClr val="0563C1"/>`],
  ["folHlink", `<a:srgbClr val="954F72"/>`],
]
  .map(([name, color]) => `<a:${name}>${color}</a:${name}>`)
  .join("");
const FILL = `<a:solidFill><a:schemeClr val="phClr"/></a:solidFill>`;
const line = (w: number): string =>
  `<a:ln w="${w}" cap="flat" cmpd="sng" algn="ctr">${FILL}<a:prstDash val="solid"/></a:ln>`;
const font = (name: string): string =>
  `<a:latin typeface="${name}"/><a:ea typeface=""/><a:cs typeface=""/>`;
const EFFECT = `<a:effectStyle><a:effectLst/></a:effectStyle>`;

/** Excel wants three entries of each kind in the format scheme. */
const THEME = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office">${COLORS}</a:clrScheme><a:fontScheme name="Office"><a:majorFont>${font("Calibri Light")}</a:majorFont><a:minorFont>${font("Calibri")}</a:minorFont></a:fontScheme><a:fmtScheme name="Office"><a:fillStyleLst>${FILL.repeat(3)}</a:fillStyleLst><a:lnStyleLst>${line(6350)}${line(12700)}${line(19050)}</a:lnStyleLst><a:effectStyleLst>${EFFECT.repeat(3)}</a:effectStyleLst><a:bgFillStyleLst>${FILL.repeat(3)}</a:bgFillStyleLst></a:fmtScheme></a:themeElements><a:objectDefaults/><a:extraClrSchemeLst/></a:theme>`;

/** The bytes of a new tracker; reading them finds nothing out of place. */
export async function newTrackerBytes(
  statusMode: StatusMode,
  now = new Date(),
): Promise<Uint8Array> {
  const styles = new Styles(EMPTY_STYLES, []);
  const date = styles.withNumberFormat(0, DATE_FORMAT);
  const width = STANDARD_COLUMNS.length;
  const last = cellRef(1, width).replace(/\d/, "");
  const pkg = Package.create([
    { name: "[Content_Types].xml", text: CONTENT_TYPES },
    { name: "_rels/.rels", text: PACKAGE_RELS },
    { name: "docProps/core.xml", text: core(now) },
    { name: "docProps/app.xml", text: APP },
    {
      name: "xl/workbook.xml",
      text: `${HEAD}<workbook xmlns="${MAIN}" xmlns:r="${OFFICE}/relationships"><workbookPr/><bookViews><workbookView xWindow="0" yWindow="0" windowWidth="24000" windowHeight="12000"/></bookViews><sheets><sheet name="${MAIN_TITLE}" sheetId="1" r:id="rId1"/></sheets><definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">${MAIN_TITLE}!$A$1:$${last}$1</definedName></definedNames></workbook>`,
    },
    { name: "xl/_rels/workbook.xml.rels", text: WORKBOOK_RELS },
    { name: "xl/styles.xml", text: styles.text },
    { name: "xl/theme/theme1.xml", text: THEME },
    {
      name: "xl/worksheets/sheet1.xml",
      text: blankTab(width, {
        selected: true,
        filter: true,
        styles: new Map(
          DATE_COLUMNS.map((c) => [STANDARD_COLUMNS.indexOf(c) + 1, date]),
        ),
      }),
    },
  ]);
  const book = await Book.open(await pkg.bytes(now), now);
  book.apply({
    header: STANDARD_COLUMNS,
    sides: {
      statuses: statusesTable(SEED_LABELS),
      categories: categoriesTable(SEED_CATEGORIES),
      settings: settingsTable({ statusMode, ...SEED_SETTINGS }),
    },
    details: { kind: "seed", table: seedDetailsTable() },
  });
  tidy(book);
  return book.bytes();
}
