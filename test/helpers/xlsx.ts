import { colLetters } from "@/backends/excel-file/refs/a1";
import {
  deflateEntry,
  inflateEntry,
  readZip,
  writeZip,
} from "@/backends/excel-file/container/zip";

const enc = new TextEncoder();
const dec = new TextDecoder();

/** Builds an archive with every part deflated, in the order given. */
export async function zipOf(
  parts: Record<string, string | Uint8Array>,
): Promise<Uint8Array> {
  const entries = [];
  for (const [name, content] of Object.entries(parts)) {
    const bytes = typeof content === "string" ? enc.encode(content) : content;
    entries.push(await deflateEntry(name, bytes));
  }
  return writeZip(entries);
}

/** Every entry of an archive as UTF-8 text, keyed by name. */
export async function partsOf(
  bytes: Uint8Array,
): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const entry of readZip(bytes)) {
    out[entry.name] = dec.decode(await inflateEntry(entry));
  }
  return out;
}

export const MAIN_CT =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml";
export const SHEET_CT =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml";
const NS_MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const NS_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';

/** A small, valid styles part: one font, two fills, one border, one cell format. */
export const PLAIN_STYLES =
  DECL +
  `<styleSheet xmlns="${NS_MAIN}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>` +
  '<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>';

/** A theme with the twelve colours in file order: dk1 black, lt1 white, accent1 blue. */
export const PLAIN_THEME =
  DECL +
  '<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office">' +
  '<a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>' +
  '<a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>' +
  '<a:dk2><a:srgbClr val="1F497D"/></a:dk2>' +
  '<a:lt2><a:srgbClr val="EEECE1"/></a:lt2>' +
  '<a:accent1><a:srgbClr val="4F81BD"/></a:accent1>' +
  '<a:accent2><a:srgbClr val="C0504D"/></a:accent2>' +
  '<a:accent3><a:srgbClr val="9BBB59"/></a:accent3>' +
  '<a:accent4><a:srgbClr val="8064A2"/></a:accent4>' +
  '<a:accent5><a:srgbClr val="4BACC6"/></a:accent5>' +
  '<a:accent6><a:srgbClr val="F79646"/></a:accent6>' +
  '<a:hlink><a:srgbClr val="0000FF"/></a:hlink>' +
  '<a:folHlink><a:srgbClr val="800080"/></a:folHlink>' +
  "</a:clrScheme></a:themeElements></a:theme>";

export interface PlainSheet {
  title: string;
  /** Value tables: row i is row i + 1, column j is column j. */
  rows?: (string | number | boolean | null)[][];
  /** Raw markup placed after sheetData. */
  extra?: string;
}

function esc(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * The XML parts of a plain workbook built from value tables. Strings go to the
 * shared string table, as Excel writes them. Each part can be replaced by the
 * caller; the returned record is the archive's entries.
 */
export function workbookParts(opts: {
  sheets: PlainSheet[];
  styles?: string;
}): Record<string, string> {
  const shared: string[] = [];
  const sharedIndex = new Map<string, number>();
  const sheetParts: Record<string, string> = {};
  opts.sheets.forEach((sheet, n) => {
    const rows = (sheet.rows ?? []).map((row, i) => {
      const cells = row
        .map((value, j) => {
          const ref = colRef(i + 1, j);
          if (value === null) return "";
          if (typeof value === "boolean")
            return `<c r="${ref}" t="b"><v>${value ? 1 : 0}</v></c>`;
          if (typeof value === "number")
            return `<c r="${ref}"><v>${value}</v></c>`;
          let idx = sharedIndex.get(value);
          if (idx === undefined) {
            idx = shared.length;
            shared.push(value);
            sharedIndex.set(value, idx);
          }
          return `<c r="${ref}" t="s"><v>${idx}</v></c>`;
        })
        .join("");
      return `<row r="${i + 1}">${cells}</row>`;
    });
    sheetParts[`xl/worksheets/sheet${n + 1}.xml`] =
      DECL +
      `<worksheet xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheetData>${rows.join("")}</sheetData>${sheet.extra ?? ""}</worksheet>`;
  });
  const sst =
    DECL +
    `<sst xmlns="${NS_MAIN}" count="${shared.length}" uniqueCount="${shared.length}">` +
    shared
      .map((s) => `<si><t xml:space="preserve">${esc(s)}</t></si>`)
      .join("") +
    "</sst>";
  const sheetRels = opts.sheets.map(
    (_, n) =>
      `<Relationship Id="rId${n + 1}" Type="${NS_REL}/worksheet" Target="worksheets/sheet${n + 1}.xml"/>`,
  );
  const k = opts.sheets.length;
  const workbookRels =
    DECL +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
    sheetRels.join("") +
    `<Relationship Id="rId${k + 1}" Type="${NS_REL}/sharedStrings" Target="sharedStrings.xml"/>` +
    `<Relationship Id="rId${k + 2}" Type="${NS_REL}/styles" Target="styles.xml"/>` +
    `<Relationship Id="rId${k + 3}" Type="${NS_REL}/theme" Target="theme/theme1.xml"/>` +
    "</Relationships>";
  const sheetsXml = opts.sheets
    .map(
      (s, n) =>
        `<sheet name="${esc(s.title)}" sheetId="${n + 1}" r:id="rId${n + 1}"/>`,
    )
    .join("");
  const overrides = opts.sheets
    .map(
      (_, n) =>
        `<Override PartName="/xl/worksheets/sheet${n + 1}.xml" ContentType="${SHEET_CT}"/>`,
    )
    .join("");
  return {
    "[Content_Types].xml":
      DECL +
      `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      `<Override PartName="/xl/workbook.xml" ContentType="${MAIN_CT}"/>` +
      overrides +
      '<Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>' +
      '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '<Override PartName="/xl/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>' +
      "</Types>",
    "_rels/.rels":
      DECL +
      `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${NS_REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml":
      DECL +
      `<workbook xmlns="${NS_MAIN}" xmlns:r="${NS_REL}"><sheets>${sheetsXml}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": workbookRels,
    ...sheetParts,
    "xl/sharedStrings.xml": sst,
    "xl/styles.xml": opts.styles ?? PLAIN_STYLES,
    "xl/theme/theme1.xml": PLAIN_THEME,
  };
}

function colRef(row: number, col: number): string {
  return `${colLetters(col)}${row}`;
}
