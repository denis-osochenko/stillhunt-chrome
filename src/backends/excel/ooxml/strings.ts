import type { El } from "./xml";

/** The text of a string item (`si`, `is`): plain and rich pieces joined, phonetic hints left out. */
export function richText(el: El): string {
  let out = "";
  for (const c of el.children) {
    if (c.name === "t") out += c.text;
    else if (c.name === "r")
      for (const t of c.children) if (t.name === "t") out += t.text;
  }
  return decodeEscapes(out);
}

/** `_x000D_` and its like: characters XML cannot hold, as the format writes them. */
export function decodeEscapes(s: string): string {
  if (!s.includes("_x")) return s;
  return s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) =>
    String.fromCharCode(parseInt(hex, 16)),
  );
}

/** The other way round; text that already looks like such an escape gets its underscore escaped. */
export function encodeEscapes(s: string): string {
  return s
    .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_")
    .replace(
      /[\u0000-\u0008\u000B-\u001F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g,
      (c) =>
        `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`,
    );
}

/** The shared strings part, read only: new text is written into its cell. */
export class SharedStrings {
  private readonly items: El[];
  private readonly texts: string[] = [];

  constructor(root: El | undefined) {
    this.items = root?.all("si") ?? [];
  }

  at(index: number): string {
    const el = this.items[index];
    if (el === undefined) return "";
    return (this.texts[index] ??= richText(el));
  }
}
