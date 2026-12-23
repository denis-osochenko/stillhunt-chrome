/**
 * Refusals on open (excel PRD §4.4, §8, M5, M8): a file that is password
 * protected, not an .xlsx, or holds something the tracker cannot keep safely.
 * The message names the thing in plain words.
 */
import { TrackerError } from "@/errors";
import { attr } from "./xml";
import type { Package } from "./package";
import { contentTypeOf, definedNames, notExcel, workbookPrOf } from "./sheets";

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

/** True when a defined name's text refers to the sheet (`Tracker!` or `'My tab'!`). */
function mentionsSheet(text: string, sheet: string): boolean {
  const escaped = sheet.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9_.])'?${escaped}'?!`, "i").test(text);
}

/** Refuses what the tracker cannot keep: charts, pivot tables, macros, links to other files, named ranges on the tracker tab, 1904 dates. */
export function checkSupported(
  pkg: Package,
  wbPart: string,
  mainName: string,
): void {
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
  for (const name of definedNames(pkg, wbPart)) {
    if (name.name.startsWith("_xlnm.")) continue;
    if (mentionsSheet(name.text, mainName)) unsupported("a named range");
  }
}
