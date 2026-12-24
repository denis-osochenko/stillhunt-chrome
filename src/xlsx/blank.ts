/** An empty package with the given tabs (excel LLD §5 `create`). */
import { REL_NS } from "./package";
import { blankStyles, MAIN_NS } from "./workbook";
import { packEntry, writeZip } from "./zip";

const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
const SML = "application/vnd.openxmlformats-officedocument.spreadsheetml";
const PKG = "http://schemas.openxmlformats.org/package/2006";

const relationships = (items: [string, string][]): string =>
  `${DECL}<Relationships xmlns="${PKG}/relationships">` +
  items
    .map(
      ([type, target], i) =>
        `<Relationship Id="rId${i + 1}" Type="${REL_NS}/${type}" Target="${target}"/>`,
    )
    .join("") +
  "</Relationships>";

/** `names` must be plain: nothing in them is escaped. */
export async function blankPackage(
  names: readonly string[],
): Promise<Uint8Array> {
  const sheets = names.map((name, i) => ({ name, n: i + 1 }));
  const override = (part: string, type: string): string =>
    `<Override PartName="/${part}" ContentType="${SML}.${type}+xml"/>`;
  const parts: [string, string][] = [
    [
      "[Content_Types].xml",
      `${DECL}<Types xmlns="${PKG}/content-types">` +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        override("xl/workbook.xml", "sheet.main") +
        sheets
          .map((s) => override(`xl/worksheets/sheet${s.n}.xml`, "worksheet"))
          .join("") +
        override("xl/styles.xml", "styles") +
        "</Types>",
    ],
    ["_rels/.rels", relationships([["officeDocument", "xl/workbook.xml"]])],
    [
      "xl/workbook.xml",
      `${DECL}<workbook xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><bookViews><workbookView/></bookViews><sheets>` +
        sheets
          .map(
            (s) =>
              `<sheet name="${s.name}" sheetId="${s.n}" r:id="rId${s.n}"/>`,
          )
          .join("") +
        "</sheets></workbook>",
    ],
    [
      "xl/_rels/workbook.xml.rels",
      relationships([
        ...sheets.map((s): [string, string] => [
          "worksheet",
          `worksheets/sheet${s.n}.xml`,
        ]),
        ["styles", "styles.xml"],
      ]),
    ],
    ...sheets.map((s): [string, string] => [
      `xl/worksheets/sheet${s.n}.xml`,
      `${DECL}<worksheet xmlns="${MAIN_NS}" xmlns:r="${REL_NS}"><sheetData></sheetData></worksheet>`,
    ]),
    ["xl/styles.xml", blankStyles()],
  ];
  const utf8 = new TextEncoder();
  return writeZip(
    await Promise.all(
      parts.map(([name, text]) => packEntry(name, utf8.encode(text))),
    ),
  );
}
