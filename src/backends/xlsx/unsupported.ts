/**
 * Refusals on open (excel PRD §4.4, §8, M5, M8): a file that is password
 * protected, not an .xlsx, or holds something the tracker cannot keep safely.
 * The message names the thing in plain words.
 */
import { TrackerError } from "@/errors";
import { attr, elementChildren, type XmlElement } from "./xml";
import { parseRels, REL_TABLE, relsPathOf, type Package } from "./package";
import {
  contentTypeOf,
  definedNames,
  notExcel,
  workbookPrOf,
  type SheetEntry,
} from "./sheets";

/** The OLE/CFB signature: legacy .xls and password-protected .xlsx files are both this container. */
const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function startsWith(bytes: Uint8Array, magic: readonly number[]): boolean {
  return magic.every((b, i) => bytes[i] === b);
}

/** The name of a stream inside a CFB file, as UTF-16LE bytes. */
function containsUtf16(bytes: Uint8Array, text: string): boolean {
  const pattern = new Uint8Array(
    [...text].flatMap((ch) => [ch.charCodeAt(0), 0]),
  );
  outer: for (let i = 0; i + pattern.length <= bytes.length; i++) {
    for (let j = 0; j < pattern.length; j++)
      if (bytes[i + j] !== pattern[j]) continue outer;
    return true;
  }
  return false;
}

/**
 * A CFB container: an encrypted .xlsx when it holds the encryption streams, otherwise an older
 * format that is not an .xlsx.
 */
export function refuseCfb(bytes: Uint8Array): void {
  if (!startsWith(bytes, CFB_MAGIC)) return;
  if (
    containsUtf16(bytes, "EncryptedPackage") ||
    containsUtf16(bytes, "EncryptionInfo")
  ) {
    throw new TrackerError("FileEncrypted", "it has a password");
  }
  throw notExcel();
}

function unsupported(what: string): never {
  throw new TrackerError("FileUnsupported", what);
}

/**
 * True when a defined name's text refers to the sheet (`Tracker!` or `'My tab'!`). A quoted name doubles its
 * apostrophes (`'Bob''s jobs'!`), so the name is matched in that form.
 */
function mentionsSheet(text: string, sheet: string): boolean {
  const quoted = sheet.replace(/'/g, "''");
  const escaped = quoted.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\p{L}\\p{N}_.])'?${escaped}'?!`, "iu").test(text);
}

/**
 * Refuses a worksheet whose root, sheetData, rows or cells carry a namespace prefix: the codec writes unprefixed
 * element names, which would duplicate or misplace cells in such a sheet (excel PRD M8).
 */
export function checkSheetXml(root: XmlElement): void {
  const prefixed = (el: XmlElement): boolean => el.name.includes(":");
  const data = elementChildren(root).find(
    (el) => el.name.replace(/^.*:/, "") === "sheetData",
  );
  const usesPrefix =
    prefixed(root) ||
    (data !== undefined &&
      (prefixed(data) ||
        elementChildren(data).some(
          (row) => prefixed(row) || elementChildren(row).some(prefixed),
        )));
  if (usesPrefix) unsupported("a sheet with XML namespace prefixes");
  // Cells are found by their address when they are written; a cell without one would be written again, not changed.
  const unaddressed =
    data !== undefined &&
    elementChildren(data, "row").some((row) =>
      elementChildren(row, "c").some((c) => attr(c, "r") === undefined),
    );
  if (unaddressed) unsupported("a sheet whose cells have no addresses");
}

/**
 * Refuses what the tracker cannot keep: charts, pivot tables, macros, links to other files, named ranges, print
 * areas and print titles on the tracker tab, tables on the tracker tab, 1904 dates (excel PRD §5, M8).
 */
export function checkSupported(
  pkg: Package,
  wbPart: string,
  main: SheetEntry,
): void {
  const mainName = main.name;
  for (const path of pkg.paths()) {
    if (path.startsWith("xl/charts/") || path.startsWith("xl/chartsheets/"))
      unsupported("a chart");
    if (path.startsWith("xl/pivotTables/") || path.startsWith("xl/pivotCache/"))
      unsupported("a pivot table");
    if (path.endsWith("vbaProject.bin")) unsupported("a macro");
    if (path.startsWith("xl/externalLinks/"))
      unsupported("a link to another file");
  }
  const type = contentTypeOf(pkg, wbPart) ?? "";
  if (/macroEnabled|vbaProject/i.test(type)) unsupported("a macro");
  const wbPr = workbookPrOf(pkg, wbPart);
  if (wbPr !== undefined && /^(1|true)$/i.test(attr(wbPr, "date1904") ?? "")) {
    unsupported("dates in the 1904 system");
  }
  const mainRels = pkg.xml(relsPathOf(main.part));
  if (
    mainRels !== undefined &&
    parseRels(mainRels).some((r) => r.type === REL_TABLE)
  )
    unsupported("a table");
  for (const name of definedNames(pkg, wbPart)) {
    if (
      name.name === "_xlnm.Print_Area" ||
      name.name === "_xlnm.Print_Titles"
    ) {
      if (mentionsSheet(name.text, mainName))
        unsupported(
          name.name === "_xlnm.Print_Area" ? "a print area" : "print titles",
        );
      continue;
    }
    if (name.name.startsWith("_xlnm.")) continue;
    if (mentionsSheet(name.text, mainName)) unsupported("a named range");
  }
}
