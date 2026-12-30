/** Shared strings: reading any of them, adding plain ones. */
import type { XmlElement } from "./xml";

/** `_x000D_` style escapes for characters XML cannot hold. */
export const unescapeText = (s: string): string =>
  s.includes("_x")
    ? s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, hex: string) =>
        String.fromCharCode(parseInt(hex, 16)),
      )
    : s;

/** The reverse: control characters are escaped, and text that looks like an escape is kept literal. */
export const escapeText = (s: string): string =>
  s
    .replace(/_(?=x[0-9A-Fa-f]{4}_)/g, "_x005F_")
    .replace(
      /[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g,
      (c) =>
        `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, "0")}_`,
    );

/** Text of an `<si>` or `<is>`: plain or rich, without phonetic hints. */
export function stringText(si: XmlElement): string {
  let out = "";
  for (const c of si.elements()) {
    if (c.local === "t") out += c.text();
    else if (c.local === "r") out += c.first("t")?.text() ?? "";
  }
  return unescapeText(out);
}

export class SharedStrings {
  private readonly texts: string[];
  private readonly plain = new Map<string, number>();

  constructor(
    private readonly root: XmlElement,
    private readonly onChange: () => void,
  ) {
    const items = root.all("si");
    this.texts = items.map(stringText);
    items.forEach((si, i) => {
      const only = si.elements();
      const text = this.texts[i] as string;
      if (only.length === 1 && only[0]?.local === "t" && !this.plain.has(text))
        this.plain.set(text, i);
    });
  }

  get(index: number): string {
    return this.texts[index] ?? "";
  }

  /** The index of a plain string, added when there is none. */
  add(text: string): number {
    const known = this.plain.get(text);
    if (known !== undefined) return known;
    const t = this.root.make("t").setText(escapeText(text));
    if (text !== text.trim() || /\s{2}|[\n\t]/.test(text))
      t.set("xml:space", "preserve");
    const si = this.root.make("si");
    si.add(t);
    // After the last string: an extension list may follow.
    this.root.insertInOrder(si, ["si", "extLst"]);
    const index = this.texts.push(text) - 1;
    this.plain.set(text, index);
    this.root.set("uniqueCount", this.texts.length);
    this.root.unset("count"); // optional, and it counts uses
    this.onChange();
    return index;
  }
}
