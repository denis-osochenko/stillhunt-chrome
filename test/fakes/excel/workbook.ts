/** Builds `.xlsx` packages from XML strings and zips the fixture folders. */
import fs from "node:fs";
import path from "node:path";
import { packEntry, writeZip } from "@/xlsx/zip";

const FIXTURES = path.resolve("test/fixtures/xlsx"); // from the repo root
export const MAIN_NS =
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
export const REL_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const CT = "http://schemas.openxmlformats.org/package/2006/content-types";
const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export async function zipParts(
  parts: Record<string, string | Uint8Array>,
): Promise<Uint8Array> {
  const utf8 = new TextEncoder();
  const entries = await Promise.all(
    Object.entries(parts).map(([name, data]) =>
      packEntry(name, typeof data === "string" ? utf8.encode(data) : data),
    ),
  );
  return writeZip(entries);
}

/** The parts of one fixture folder, `[Content_Types].xml` first. */
export function fixtureParts(name: string): Record<string, Uint8Array> {
  const root = path.join(FIXTURES, name);
  const files = fs
    .readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((f) => fs.statSync(path.join(root, f)).isFile())
    .map((f) => f.split(path.sep).join("/"))
    .sort((a, b) =>
      a.startsWith("[") ? -1 : b.startsWith("[") ? 1 : a < b ? -1 : 1,
    );
  return Object.fromEntries(
    files.map((f) => [f, new Uint8Array(fs.readFileSync(path.join(root, f)))]),
  );
}

export const fixture = (name: string): Promise<Uint8Array> =>
  zipParts(fixtureParts(name));

export const FIXTURE_NAMES = ["excel-windows", "excel-mac", "google-sheets"];

/** The start of a password-protected workbook: an OLE file naming its package. */
export const ENCRYPTED = new Uint8Array([
  0xd0,
  0xcf,
  0x11,
  0xe0,
  0xa1,
  0xb1,
  0x1a,
  0xe1,
  ...[..."EncryptedPackage"].flatMap((c) => [c.charCodeAt(0), 0]),
]);

export const esc = (s: string): string =>
  s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** A value, a formula with its cached result, or raw `<c>` attributes and content. */
export type CellSpec =
  | string
  | number
  | boolean
  | null
  | { f: string; v?: string | number; s?: number }
  | { v: string | number; s: number };

export function letter(i: number): string {
  return i < 26
    ? String.fromCharCode(65 + i)
    : letter(Math.floor(i / 26) - 1) + letter(i % 26);
}

export function cellXml(ref: string, c: CellSpec): string {
  if (c === null || c === "") return "";
  if (typeof c === "string")
    return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${esc(c)}</t></is></c>`;
  if (typeof c === "number") return `<c r="${ref}"><v>${c}</v></c>`;
  if (typeof c === "boolean")
    return `<c r="${ref}" t="b"><v>${c ? 1 : 0}</v></c>`;
  const s = c.s === undefined ? "" : ` s="${c.s}"`;
  if ("f" in c) {
    const v = c.v === undefined ? "" : `<v>${esc(String(c.v))}</v>`;
    const t = typeof c.v === "string" ? ' t="str"' : "";
    return `<c r="${ref}"${s}${t}><f>${esc(c.f)}</f>${v}</c>`;
  }
  return typeof c.v === "number"
    ? `<c r="${ref}"${s}><v>${c.v}</v></c>`
    : `<c r="${ref}"${s} t="inlineStr"><is><t>${esc(c.v)}</t></is></c>`;
}

export function rowsXml(rows: readonly (readonly CellSpec[])[]): string {
  return rows
    .map((row, r) => {
      const cells = row
        .map((c, i) => cellXml(`${letter(i)}${r + 1}`, c))
        .join("");
      return `<row r="${r + 1}">${cells}</row>`;
    })
    .join("");
}

export interface Rel {
  id: string;
  /** The last segment of the relationship type, or a whole type URI. */
  type: string;
  target: string;
  external?: true;
}

export const relsXml = (rels: readonly Rel[]): string =>
  `${DECL}<Relationships xmlns="${PKG_REL}">` +
  rels
    .map((r) => {
      const type = r.type.includes("/") ? r.type : `${REL_NS}/${r.type}`;
      const mode = r.external ? ' TargetMode="External"' : "";
      return `<Relationship Id="${r.id}" Type="${type}" Target="${esc(r.target)}"${mode}/>`;
    })
    .join("") +
  "</Relationships>";

export interface SheetSpec {
  name: string;
  rows?: readonly (readonly CellSpec[])[];
  /** Raw `<row>` elements, used instead of `rows`. */
  data?: string;
  /** Elements before `sheetData`. */
  before?: string;
  /** Elements after `sheetData`. */
  after?: string;
  rels?: readonly Rel[];
  state?: string;
}

export interface PackageSpec {
  sheets: readonly SheetSpec[];
  definedNames?: string;
  workbookPr?: string;
  /** Extra parts by path, with their content type when one is needed. */
  parts?: Record<string, string | Uint8Array>;
  types?: Record<string, string>;
  workbookRels?: readonly Rel[];
  /** The inner XML of `<styleSheet>`. */
  styles?: string;
}

const SHEET_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml";

export const MINIMAL_STYLES =
  '<fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>' +
  '<fills count="2"><fill><patternFill patternType="none"/></fill>' +
  '<fill><patternFill patternType="gray125"/></fill></fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>';

export function sheetXml(s: SheetSpec): string {
  const data = s.data ?? rowsXml(s.rows ?? []);
  return (
    `${DECL}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">` +
    `${s.before ?? ""}<sheetData>${data}</sheetData>${s.after ?? ""}</worksheet>`
  );
}

export function packageParts(
  spec: PackageSpec,
): Record<string, string | Uint8Array> {
  const overrides: Record<string, string> = {
    "xl/workbook.xml": `${SHEET_TYPE}.sheet.main+xml`,
    "xl/styles.xml": `${SHEET_TYPE}.styles+xml`,
    ...spec.types,
  };
  spec.sheets.forEach((_, i) => {
    overrides[`xl/worksheets/sheet${i + 1}.xml`] =
      `${SHEET_TYPE}.worksheet+xml`;
  });
  const parts: Record<string, string | Uint8Array> = {
    "[Content_Types].xml":
      `${DECL}<Types xmlns="${CT}">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      Object.entries(overrides)
        .map(([p, t]) => `<Override PartName="/${p}" ContentType="${t}"/>`)
        .join("") +
      "</Types>",
    "_rels/.rels": relsXml([
      { id: "rId1", type: "officeDocument", target: "xl/workbook.xml" },
    ]),
    "xl/workbook.xml":
      `${DECL}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}">` +
      `${spec.workbookPr ?? ""}<sheets>` +
      spec.sheets
        .map(
          (s, i) =>
            `<sheet name="${esc(s.name)}" sheetId="${i + 1}"${s.state ? ` state="${s.state}"` : ""} r:id="rId${i + 1}"/>`,
        )
        .join("") +
      "</sheets>" +
      (spec.definedNames
        ? `<definedNames>${spec.definedNames}</definedNames>`
        : "") +
      "</workbook>",
    "xl/_rels/workbook.xml.rels": relsXml([
      ...spec.sheets.map((_, i) => ({
        id: `rId${i + 1}`,
        type: "worksheet",
        target: `worksheets/sheet${i + 1}.xml`,
      })),
      { id: "rIdStyles", type: "styles", target: "styles.xml" },
      ...(spec.workbookRels ?? []),
    ]),
    "xl/styles.xml": `${DECL}<styleSheet xmlns="${MAIN_NS}">${spec.styles ?? MINIMAL_STYLES}</styleSheet>`,
  };
  spec.sheets.forEach((s, i) => {
    parts[`xl/worksheets/sheet${i + 1}.xml`] = sheetXml(s);
    if (s.rels)
      parts[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = relsXml(s.rels);
  });
  return { ...parts, ...spec.parts };
}

export const buildPackage = (spec: PackageSpec): Promise<Uint8Array> =>
  zipParts(packageParts(spec));
