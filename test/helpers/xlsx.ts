/** Builds small .xlsx files from XML, as another program might write them. */
import { writeZip } from "@/backends/excel/ooxml/zip";

export const MAIN_NS =
  "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
export const REL_NS =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE_NS = "http://schemas.openxmlformats.org/package/2006";
const TYPE = "application/vnd.openxmlformats-officedocument";

export function makeXlsx(parts: Record<string, string>): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  return writeZip(
    Object.entries(parts).map(([name, xml]) => ({
      name,
      data: encoder.encode(xml),
    })),
  );
}

export interface SimpleXlsx {
  sheets: { title: string; rowsXml: string; tail?: string }[];
  /** Plain texts of the shared strings; without it there is no such part. */
  strings?: string[];
  stylesXml?: string;
  /** More parts, or replacements of the generated ones. */
  extra?: Record<string, string>;
}

const escape = (text: string) =>
  text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

/** The workbook's relationship and the content type of the parts that have one. */
const KNOWN: [RegExp, string, string][] = [
  [/^xl\/worksheets\/.*\.xml$/, "worksheet", "spreadsheetml.worksheet"],
  [/^xl\/chartsheets\/.*\.xml$/, "chartsheet", "spreadsheetml.chartsheet"],
  [/^xl\/styles\.xml$/, "styles", "spreadsheetml.styles"],
  [/^xl\/sharedStrings\.xml$/, "sharedStrings", "spreadsheetml.sharedStrings"],
  [/^xl\/calcChain\.xml$/, "calcChain", "spreadsheetml.calcChain"],
  [/^xl\/theme\/.*\.xml$/, "theme", "theme"],
];

export function simpleXlsx({
  sheets,
  strings,
  stylesXml,
  extra = {},
}: SimpleXlsx): Promise<Uint8Array> {
  const parts: Record<string, string> = {};
  sheets.forEach(({ rowsXml, tail = "" }, i) => {
    parts[`xl/worksheets/sheet${i + 1}.xml`] =
      `<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheetData>${rowsXml}</sheetData>${tail}</worksheet>`;
  });
  if (strings)
    parts["xl/sharedStrings.xml"] =
      `<sst xmlns="${MAIN_NS}" count="${strings.length}" uniqueCount="${strings.length}">` +
      strings.map((s) => `<si><t>${escape(s)}</t></si>`).join("") +
      "</sst>";
  if (stylesXml) parts["xl/styles.xml"] = stylesXml;
  Object.assign(parts, extra);

  const overrides = [`/xl/workbook.xml|spreadsheetml.sheet.main`];
  const rels: string[] = [];
  for (const path of Object.keys(parts)) {
    const known = KNOWN.find(([pattern]) => pattern.test(path));
    if (!known) continue;
    overrides.push(`/${path}|${known[2]}`);
    rels.push(
      `<Relationship Id="rId${rels.length + 1}" Type="${REL_NS}/${known[1]}" Target="${path.slice(3)}"/>`,
    );
  }
  const idOf = (i: number) => {
    const target = `Target="worksheets/sheet${i + 1}.xml"`;
    return /Id="([^"]+)"/.exec(rels.find((r) => r.includes(target)) ?? "")?.[1];
  };
  const tabs = sheets.map(
    ({ title }, i) =>
      `<sheet name="${escape(title)}" sheetId="${i + 1}" r:id="${idOf(i)}"/>`,
  );
  return makeXlsx({
    "[Content_Types].xml":
      `<Types xmlns="${PACKAGE_NS}/content-types">` +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      overrides
        .map((o) => {
          const [name, type] = o.split("|");
          return `<Override PartName="${name}" ContentType="${TYPE}.${type}+xml"/>`;
        })
        .join("") +
      "</Types>",
    "_rels/.rels":
      `<Relationships xmlns="${PACKAGE_NS}/relationships">` +
      `<Relationship Id="rId1" Type="${REL_NS}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml": `<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheets>${tabs.join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<Relationships xmlns="${PACKAGE_NS}/relationships">${rels.join("")}</Relationships>`,
    ...parts,
  });
}
