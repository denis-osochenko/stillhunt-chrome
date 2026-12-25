// The link behind a cell. Its address is stored apart from the cell's text, so a new text alone would leave the old address.
import { parseArea } from "./a1";
import { REL_BASE } from "./shared-strings";
import type { Sheet } from "./sheet";
import { relId, type Workbook } from "./workbook";
import { attr, child, childrenOf, setAttr } from "./xml";
import { removeChild } from "./xml-order";

const isAddress = (text: string): boolean => /^https?:\/\/\S+$/i.test(text);

/**
 * Makes a cell's own link follow its new text. Where the text is the address
 * (`isLink`, or the old text was one), a web address becomes the target and any
 * other text has no link. Elsewhere, such as a linked title, the link stays.
 */
export function retargetLink(
  book: Workbook,
  sheet: Sheet,
  row: number,
  col: number,
  text: string,
  { before = "", isLink = false }: { before?: string; isLink?: boolean } = {},
): void {
  if (text !== "" && !isLink && !isAddress(before)) return;
  const list = child(sheet.root, "hyperlinks");
  if (!list) return;
  for (const link of childrenOf(list, "hyperlink")) {
    const at = parseArea(attr(link, "ref") ?? "");
    if (!at || at.r1 !== row || at.r2 !== row || at.c1 !== col || at.c2 !== col)
      continue;
    if (isAddress(text) && relId(link) !== "") {
      const id = link.attrs.find((a) => /^[^:]+:id$/.test(a.name));
      if (id)
        id.value = book.pkg.addRel(sheet.part, `${REL_BASE}hyperlink`, text);
      setAttr(link, "location", null);
    } else removeChild(list, link);
    sheet.touch();
  }
  if (childrenOf(list, "hyperlink").length === 0) removeChild(sheet.root, list);
}
