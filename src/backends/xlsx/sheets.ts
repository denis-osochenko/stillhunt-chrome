/** The workbook's parts: its sheets by name, styles, shared strings and defined names; adding a tab. */
import { TrackerError } from "@/errors";
import {
  CT_WORKSHEET,
  REL_OFFICE_DOCUMENT,
  REL_WORKSHEET,
  parseRels,
  relsPathOf,
  resolvePart,
  type Package,
  type Rel,
} from "./package";
import { NS_REL, newWorksheet } from "./worksheet";
import {
  appendChild,
  attr,
  childElement,
  elementChildren,
  newElement,
  setAttr,
  textOf,
  type XmlDoc,
  type XmlElement,
} from "./xml";

export interface SheetEntry {
  name: string;
  /** Package path of the sheet's XML part. */
  part: string;
  sheetId: number;
  /** The workbook relationship id of the sheet. */
  rId: string;
}

export function notExcel(): TrackerError {
  return new TrackerError("FileNotExcel", "it isn't a readable Excel file");
}

/** The workbook part, found through the package relationships. */
export function workbookPart(pkg: Package): string {
  const root = pkg.xml("_rels/.rels");
  if (root === undefined) throw notExcel();
  const rel = parseRels(root).find((r) => r.type === REL_OFFICE_DOCUMENT);
  if (rel === undefined) throw notExcel();
  const part = resolvePart("", rel.target);
  if (!pkg.has(part)) throw notExcel();
  return part;
}

function relsOf(pkg: Package, part: string): Rel[] {
  const doc = pkg.xml(relsPathOf(part));
  return doc === undefined ? [] : parseRels(doc);
}

/** The attribute holding a relationship id (`r:id`, whatever its prefix). */
function idAttr(el: XmlElement): { name: string; value: string } | undefined {
  const a = el.attrs.find(
    (x) => x.name === "r:id" || /^[^:]+:id$/.test(x.name),
  );
  return a === undefined
    ? undefined
    : { name: a.name, value: attr(el, a.name) ?? "" };
}

/** The sheets of the workbook in tab order. */
export function sheetsOf(pkg: Package, wbPart: string): SheetEntry[] {
  const wb = pkg.xml(wbPart);
  const sheetsEl =
    wb === undefined ? undefined : childElement(wb.root, "sheets");
  if (sheetsEl === undefined) throw notExcel();
  const rels = relsOf(pkg, wbPart);
  const out: SheetEntry[] = [];
  for (const el of elementChildren(sheetsEl, "sheet")) {
    const rId = idAttr(el)?.value ?? "";
    const rel = rels.find((r) => r.id === rId);
    if (rel === undefined) throw notExcel();
    const part = resolvePart(wbPart, rel.target);
    if (!pkg.has(part)) throw notExcel();
    out.push({
      name: attr(el, "name") ?? "",
      part,
      sheetId: Number(attr(el, "sheetId") ?? 0),
      rId,
    });
  }
  if (out.length === 0) throw notExcel();
  return out;
}

/** The part of the first relationship of a type (styles, shared strings), when there is one. */
export function partOfType(
  pkg: Package,
  wbPart: string,
  type: string,
): string | undefined {
  const rel = relsOf(pkg, wbPart).find((r) => r.type === type);
  return rel === undefined ? undefined : resolvePart(wbPart, rel.target);
}

/** Adds a worksheet part for `name` at the end of the tab list; the caller fills the part with `pkg.putXml`. */
export function addSheet(
  pkg: Package,
  wbPart: string,
  name: string,
): { entry: SheetEntry; doc: XmlDoc } {
  const wb = pkg.xml(wbPart);
  const sheetsEl =
    wb === undefined ? undefined : childElement(wb.root, "sheets");
  const relsDoc = pkg.xml(relsPathOf(wbPart));
  const ctDoc = pkg.xml("[Content_Types].xml");
  if (
    wb === undefined ||
    sheetsEl === undefined ||
    relsDoc === undefined ||
    ctDoc === undefined
  )
    throw notExcel();
  const sheetId =
    Math.max(
      0,
      ...elementChildren(sheetsEl, "sheet").map((s) =>
        Number(attr(s, "sheetId") ?? 0),
      ),
    ) + 1;
  const used = new Set(parseRels(relsDoc).map((r) => r.id));
  let n = 1;
  while (used.has(`rId${n}`)) n++;
  const rId = `rId${n}`;
  let k = 1;
  while (pkg.has(`xl/worksheets/sheet${k}.xml`)) k++;
  const part = `xl/worksheets/sheet${k}.xml`;
  const base = wbPart.includes("/")
    ? wbPart.slice(0, wbPart.lastIndexOf("/") + 1)
    : "";
  appendChild(
    relsDoc.root,
    newElement("Relationship", {
      Id: rId,
      Type: REL_WORKSHEET,
      Target: part.slice(base.length),
    }),
  );
  const prefix =
    idAttr(elementChildren(sheetsEl, "sheet")[0] ?? sheetsEl)?.name.split(
      ":",
    )[0] ?? "r";
  if (prefix !== "" && attr(wb.root, `xmlns:${prefix}`) === undefined) {
    setAttr(wb.root, `xmlns:${prefix}`, NS_REL);
  }
  appendChild(
    sheetsEl,
    newElement("sheet", {
      name,
      sheetId: String(sheetId),
      [`${prefix}:id`]: rId,
    }),
  );
  appendChild(
    ctDoc.root,
    newElement("Override", { PartName: `/${part}`, ContentType: CT_WORKSHEET }),
  );
  return { entry: { name, part, sheetId, rId }, doc: newWorksheet() };
}

/** The workbookPr element (date system), when there is one. */
export function workbookPrOf(
  pkg: Package,
  wbPart: string,
): XmlElement | undefined {
  const wb = pkg.xml(wbPart);
  return wb === undefined ? undefined : childElement(wb.root, "workbookPr");
}

/** The defined names of the workbook: name and text. */
export function definedNames(
  pkg: Package,
  wbPart: string,
): { name: string; text: string }[] {
  const wb = pkg.xml(wbPart);
  const names =
    wb === undefined ? undefined : childElement(wb.root, "definedNames");
  if (names === undefined) return [];
  return elementChildren(names, "definedName").map((el) => ({
    name: attr(el, "name") ?? "",
    text: textOf(el),
  }));
}

/** Content type of a part, from the package's [Content_Types].xml overrides, or undefined. */
export function contentTypeOf(pkg: Package, part: string): string | undefined {
  const ct = pkg.xml("[Content_Types].xml");
  if (ct === undefined) return undefined;
  const found = elementChildren(ct.root, "Override").find(
    (o) => attr(o, "PartName") === `/${part}`,
  );
  return found === undefined ? undefined : attr(found, "ContentType");
}
