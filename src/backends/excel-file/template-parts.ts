/**
 * The static parts of a new tracker workbook: package wiring, the workbook
 * part, a bare worksheet and the Office theme (excel HLD §4). Nothing here
 * holds dates or user data.
 */
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const NS_PKG = "http://schemas.openxmlformats.org/package/2006/relationships";
const REL_WS = `${NS_REL}/worksheet`;

const WS_CT =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
const WB_CT =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
const STYLES_CT =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml";
const THEME_CT = "application/vnd.openxmlformats-officedocument.theme+xml";
const CORE_CT = "application/vnd.openxmlformats-package.core-properties+xml";
const APP_CT =
  "application/vnd.openxmlformats-officedocument.extended-properties+xml";

/** The sheets of a new tracker, in tab order: part name and title. */
export const NEW_TABS = [
  { title: "Tracker", part: "xl/worksheets/sheet1.xml" },
  { title: "Statuses", part: "xl/worksheets/sheet2.xml" },
  { title: "Categories", part: "xl/worksheets/sheet3.xml" },
  { title: "Settings", part: "xl/worksheets/sheet4.xml" },
] as const;

export function contentTypes(): string {
  const sheets = NEW_TABS.map(
    (t) => `<Override PartName="/${t.part}" ContentType="${WS_CT}"/>`,
  ).join("");
  return (
    DECL +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    `<Override PartName="/xl/workbook.xml" ContentType="${WB_CT}"/>` +
    sheets +
    `<Override PartName="/xl/styles.xml" ContentType="${STYLES_CT}"/>` +
    `<Override PartName="/xl/theme/theme1.xml" ContentType="${THEME_CT}"/>` +
    `<Override PartName="/docProps/core.xml" ContentType="${CORE_CT}"/>` +
    `<Override PartName="/docProps/app.xml" ContentType="${APP_CT}"/>` +
    "</Types>"
  );
}

export function rootRels(): string {
  return (
    DECL +
    `<Relationships xmlns="${NS_PKG}">` +
    `<Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/>` +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
    `<Relationship Id="rId3" Type="${NS_REL}/extended-properties" Target="docProps/app.xml"/>` +
    "</Relationships>"
  );
}

export const CORE_XML =
  DECL +
  '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"></cp:coreProperties>';

export const APP_XML =
  DECL +
  '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties" xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes"></Properties>';

/** The workbook part: the four tabs, the filter name of the Tracker header, the first tab active. */
export function workbookXml(): string {
  const sheets = NEW_TABS.map(
    (t, i) =>
      `<sheet name="${t.title}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
  ).join("");
  return (
    DECL +
    `<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}">` +
    '<bookViews><workbookView activeTab="0"/></bookViews>' +
    `<sheets>${sheets}</sheets>` +
    '<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$H$1</definedName></definedNames>' +
    "</workbook>"
  );
}

export function workbookRels(): string {
  const sheets = NEW_TABS.map(
    (t, i) =>
      `<Relationship Id="rId${i + 1}" Type="${REL_WS}" Target="${t.part.replace("xl/", "")}"/>`,
  ).join("");
  return (
    DECL +
    `<Relationships xmlns="${NS_PKG}">` +
    sheets +
    `<Relationship Id="rId5" Type="${NS_REL}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId6" Type="${NS_REL}/theme" Target="theme/theme1.xml"/>` +
    "</Relationships>"
  );
}

/** A worksheet with no cells; the cells, views and columns are added by the caller. */
export function emptySheetXml(): string {
  return (
    DECL +
    `<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheetData/></worksheet>`
  );
}

/** Minimal styles: the default font, two fills, one border, one cell format; more are added on use. */
export const STYLES_XML =
  DECL +
  `<styleSheet xmlns="${NS_MAIN}">` +
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  "</styleSheet>";

const scheme = (name: string, hex: string): string =>
  `<a:${name}><a:srgbClr val="${hex}"/></a:${name}>`;

/** The Office colour scheme with the theme parts the reader needs. */
export const THEME_XML =
  DECL +
  '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office">' +
  '<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>' +
  '<a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>' +
  scheme("dk2", "1F497D") +
  scheme("lt2", "EEECE1") +
  scheme("accent1", "4F81BD") +
  scheme("accent2", "C0504D") +
  scheme("accent3", "9BBB59") +
  scheme("accent4", "8064A2") +
  scheme("accent5", "4BACC6") +
  scheme("accent6", "F79646") +
  scheme("hlink", "0000FF") +
  scheme("folHlink", "800080") +
  '</a:clrScheme><a:fontScheme name="Office"><a:majorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>' +
  '<a:minorFont><a:latin typeface="Calibri"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont></a:fontScheme>' +
  '<a:fmtScheme name="Office">' +
  '<a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>' +
  '<a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="25400"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="38100"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>' +
  "<a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>" +
  '<a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>' +
  "</a:fmtScheme></a:themeElements></a:theme>";
