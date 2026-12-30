/**
 * A piece of the styles part, or of rich text, as data: what a line kept for Undo holds in place
 * of the file's numbers (excel LLD §6).
 */
import { resolveColor } from "../colors";
import { escape, type El } from "../xml";

export interface StyleNode {
  n: string;
  a?: Record<string, string>;
  c?: StyleNode[];
}

/** A cell format by what it looks like. */
export interface StyleDef {
  /** The number format's code, or the number of a built-in one that has no code here. */
  num: { code: string } | { id: number };
  font: StyleNode;
  fill: StyleNode;
  border: StyleNode;
  alignment?: StyleNode;
  protection?: StyleNode;
  quotePrefix?: boolean;
}

/** The only elements that are read from a file or written from a copy. */
export const STYLE_ELEMENTS: ReadonlySet<string> = new Set(
  (
    "font fill border alignment protection rPr b i strike condense extend outline shadow u " +
    "vertAlign sz color name rFont family charset scheme patternFill gradientFill fgColor " +
    "bgColor stop left right top bottom diagonal start end vertical horizontal"
  ).split(" "),
);

/** A font size as the format writes it. */
export const isSize = (text: string): boolean => /^\d+(\.\d+)?$/.test(text);

const COLORS = new Set(["color", "fgColor", "bgColor"]);
const COLOR_ATTRS = new Set(["rgb", "theme", "indexed", "tint"]);

/** The element with sorted attributes and every colour as `rgb`, so that equal looks compare equal. */
export function styleNode(
  el: El,
  theme: readonly (string | null)[],
  palette: readonly string[] | null,
): StyleNode {
  let attrs = [...el.attrs()].filter(
    ([name]) => /^[A-Za-z]+$/.test(name) && name !== "xmlns",
  );
  if (COLORS.has(el.name)) {
    const rgb = resolveColor(el, theme, palette);
    if (rgb !== null)
      attrs = [
        ...attrs.filter(([name]) => !COLOR_ATTRS.has(name)),
        ["rgb", `FF${rgb.slice(1)}`],
      ];
  }
  const kids = el.children
    .filter((c) => STYLE_ELEMENTS.has(c.name))
    .filter((c) => c.name !== "sz" || isSize(c.attr("val") ?? ""))
    .map((c) => styleNode(c, theme, palette));
  return {
    n: el.name,
    ...(attrs.length > 0
      ? { a: Object.fromEntries(attrs.sort(([x], [y]) => (x < y ? -1 : 1))) }
      : {}),
    ...(kids.length > 0 ? { c: kids } : {}),
  };
}

export function nodeXml(node: StyleNode, prefix = ""): string {
  const tag = prefix + node.n;
  const attrs = Object.entries(node.a ?? {})
    .map(([name, value]) => ` ${name}="${escape(value)}"`)
    .join("");
  const inner = (node.c ?? []).map((c) => nodeXml(c, prefix)).join("");
  return inner === ""
    ? `<${tag}${attrs}/>`
    : `<${tag}${attrs}>${inner}</${tag}>`;
}
