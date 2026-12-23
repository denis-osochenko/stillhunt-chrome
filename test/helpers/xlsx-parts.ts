/** .xlsx files written part by part, the way Excel lays them out. */
import { deflateEntry, inflate, readZip, writeZip } from "@/backends/excel/zip";

const MAIN_NS = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const DOC_REL =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PKG_REL = "http://schemas.openxmlformats.org/package/2006/relationships";
const ML = "application/vnd.openxmlformats-officedocument.spreadsheetml.";

const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

export interface PartRel {
  /** The last segment of the relationship type. */
  type: string;
  /** Part name from the package root. */
  target: string;
}

export interface SheetParts {
  name: string;
  /** What goes inside <worksheet>. */
  body: string;
  rels?: PartRel[];
}

export interface XlsxParts {
  sheets: SheetParts[];
  /** Entries of <definedNames>. */
  definedNames?: string;
  workbookPr?: string;
  sharedStrings?: string[];
  /** styles.xml, whole. */
  styles?: string;
  /** Other parts by name, as whole XML documents. */
  parts?: Record<string, string>;
  /** Content type of the workbook part. */
  workbookType?: string;
}

const escape = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

const relsXml = (rels: PartRel[]): string =>
  `${head}<Relationships xmlns="${PKG_REL}">${rels
    .map(
      (r, i) =>
        `<Relationship Id="rId${i + 1}" Type="${DOC_REL}/${r.type}" Target="/${r.target}"/>`,
    )
    .join("")}</Relationships>`;

/** An inline string cell. */
export const s = (ref: string, text: string, style?: number): string =>
  `<c r="${ref}"${style === undefined ? "" : ` s="${style}"`} t="inlineStr"><is><t>${escape(text)}</t></is></c>`;

export const row = (r: number, ...cells: string[]): string =>
  `<row r="${r}">${cells.join("")}</row>`;

export async function zipOf(
  files: Record<string, string>,
): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const entries = [];
  for (const [name, text] of Object.entries(files))
    entries.push(await deflateEntry(name, encoder.encode(text)));
  return writeZip(entries);
}

export async function xlsx(parts: XlsxParts): Promise<Uint8Array> {
  const files: Record<string, string> = {};
  const sheetNames = parts.sheets.map(
    (_, i) => `xl/worksheets/sheet${i + 1}.xml`,
  );
  const overrides = [
    ["xl/workbook.xml", parts.workbookType ?? `${ML}sheet.main+xml`],
    ...sheetNames.map((n) => [n, `${ML}worksheet+xml`]),
  ];
  files["[Content_Types].xml"] =
    `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides
      .map(([n, t]) => `<Override PartName="/${n}" ContentType="${t}"/>`)
      .join("")}</Types>`;
  files["_rels/.rels"] = relsXml([
    { type: "officeDocument", target: "xl/workbook.xml" },
  ]);
  const workbookRels: PartRel[] = sheetNames.map((target) => ({
    type: "worksheet",
    target,
  }));
  if (parts.sharedStrings) {
    workbookRels.push({
      type: "sharedStrings",
      target: "xl/sharedStrings.xml",
    });
    files["xl/sharedStrings.xml"] =
      `${head}<sst xmlns="${MAIN_NS}">${parts.sharedStrings
        .map((t) => `<si><t>${escape(t)}</t></si>`)
        .join("")}</sst>`;
  }
  if (parts.styles) {
    workbookRels.push({ type: "styles", target: "xl/styles.xml" });
    files["xl/styles.xml"] = parts.styles;
  }
  files["xl/_rels/workbook.xml.rels"] = relsXml(workbookRels);
  files["xl/workbook.xml"] =
    `${head}<workbook xmlns="${MAIN_NS}" xmlns:r="${DOC_REL}">${parts.workbookPr ?? "<workbookPr/>"}<sheets>${parts.sheets
      .map(
        (sheet, i) =>
          `<sheet name="${escape(sheet.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`,
      )
      .join(
        "",
      )}</sheets>${parts.definedNames ? `<definedNames>${parts.definedNames}</definedNames>` : ""}</workbook>`;
  parts.sheets.forEach((sheet, i) => {
    files[sheetNames[i] as string] =
      `${head}<worksheet xmlns="${MAIN_NS}" xmlns:r="${DOC_REL}">${sheet.body}</worksheet>`;
    if (sheet.rels)
      files[`xl/worksheets/_rels/sheet${i + 1}.xml.rels`] = relsXml(sheet.rels);
  });
  Object.assign(files, parts.parts ?? {});
  return zipOf(files);
}

/** A part's text, or undefined when the file has no such part. */
export async function partText(
  bytes: Uint8Array,
  name: string,
): Promise<string | undefined> {
  const entry = readZip(bytes).find((e) => e.name === name);
  return entry && new TextDecoder().decode(await inflate(entry));
}

export const partNames = (bytes: Uint8Array): string[] =>
  readZip(bytes).map((e) => e.name);
