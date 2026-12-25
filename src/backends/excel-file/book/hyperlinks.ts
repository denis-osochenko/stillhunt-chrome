/**
 * Hyperlinks of a worksheet (excel HLD §4). A link to a web address has a
 * relationship; its target is the address, and `location` is a part of it.
 */
import type { Package } from "../container/package";
import { attr, childrenOf, localName, type XmlElement } from "../container/xml";

/** The relationship id of a hyperlink (`r:id`, whatever its prefix); absent for a link inside the workbook. */
export function relId(el: XmlElement): string | undefined {
  const a = el.attrs.find(([n]) => localName(n) === "id");
  return a ? attr(el, a[0]) : undefined;
}

/** An address as a person compares it: decoded, without a trailing slash. A malformed escape compares as it is. */
function normal(s: string): string {
  let text = s;
  try {
    text = decodeURI(s);
  } catch {
    // Keep the text as it is.
  }
  return text.replace(/\/$/, "");
}

/** The address a link shows: its target, plus `#` and its location when it has one. */
function addressOf(target: string, location: string | undefined): string {
  return location === undefined ? target : `${target}#${location}`;
}

/**
 * Removes the external links of one cell (`ref` is one cell). With `oldText`, only
 * a link whose address is that text goes; without it, every external link of the
 * cell goes, as when the Link column is edited (excel HLD §5).
 */
export function dropLinksAt(
  pkg: Package,
  part: string,
  hyperlinks: XmlElement,
  ref: string,
  oldText?: string,
): void {
  const rels = pkg.rels(part);
  for (const h of childrenOf(hyperlinks, "hyperlink")) {
    if (attr(h, "ref") !== ref) continue;
    const id = relId(h);
    if (id === undefined) continue;
    const target = rels.find((r) => r.id === id)?.target;
    if (
      oldText !== undefined &&
      (target === undefined ||
        normal(addressOf(target, attr(h, "location"))) !== normal(oldText))
    )
      continue;
    hyperlinks.children = hyperlinks.children.filter((n) => n !== h);
    if (!childrenOf(hyperlinks, "hyperlink").some((x) => relId(x) === id)) {
      pkg.removeRel(part, id);
    }
  }
}
