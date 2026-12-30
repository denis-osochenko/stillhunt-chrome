/** Cell formats: reading fills and number formats, adding the few a tracker needs. */
import { colorHex } from "./colors";
import { BUILT_IN_FORMATS, isDateFormat } from "./number-format";
import type { XmlElement } from "./xml";

const ORDER = [
  "numFmts",
  "fonts",
  "fills",
  "borders",
  "cellStyleXfs",
  "cellXfs",
  "cellStyles",
  "dxfs",
  "tableStyles",
  "colors",
  "extLst",
];
const FIRST_CUSTOM_FORMAT = 164;

/** `#RRGGBB` as the opaque ARGB a stylesheet holds. */
const argb = (hex: string): string => `FF${hex.slice(1).toUpperCase()}`;

export class Styles {
  constructor(
    private readonly root: XmlElement,
    private readonly theme: readonly string[],
    private readonly onChange: () => void,
  ) {}

  private list(name: string): XmlElement {
    const found = this.root.first(name);
    if (found !== undefined) return found;
    this.onChange();
    return this.root.insertInOrder(this.root.make(name), ORDER);
  }

  /** The index of an entry equal to `el`, added when there is none. */
  private index(name: string, el: XmlElement): number {
    const list = this.list(name);
    const items = list.elements();
    const text = el.toString();
    const at = items.findIndex((e) => e.toString() === text);
    if (at >= 0) return at;
    list.add(el);
    list.set("count", items.length + 1);
    this.onChange();
    return items.length;
  }

  private xf(style: number): XmlElement | undefined {
    return this.root.first("cellXfs")?.elements()[style];
  }

  /** The number format code of a cell format. */
  formatCode(style: number): string {
    const id = this.xf(style)?.int("numFmtId") ?? 0;
    const custom = this.root
      .first("numFmts")
      ?.elements()
      .find((f) => f.int("numFmtId") === id);
    return custom?.get("formatCode") ?? BUILT_IN_FORMATS[id] ?? "General";
  }

  /** The solid fill of a cell format as `#RRGGBB`; null for none or white, which count as "not coloured". */
  fill(style: number): string | null {
    const id = this.xf(style)?.int("fillId") ?? 0;
    const pattern = this.root
      .first("fills")
      ?.elements()
      [id]?.first("patternFill");
    if (pattern?.get("patternType") !== "solid") return null;
    const hex = colorHex(pattern.first("fgColor"), this.theme);
    return hex === "#FFFFFF" ? null : hex;
  }

  /** `style` with some of its parts replaced. */
  private variant(style: number, set: Record<string, number | string>): number {
    const base = this.xf(style)?.clone() ?? this.root.make("xf");
    for (const name of ["numFmtId", "fontId", "fillId", "borderId", "xfId"])
      if (base.get(name) === undefined) base.set(name, 0);
    for (const [k, v] of Object.entries(set)) base.set(k, v);
    return this.index("cellXfs", base);
  }

  /** `style` showing dates as yyyy-mm-dd; a format that already shows a date is kept. */
  asDate(style: number): number {
    if (isDateFormat(this.formatCode(style))) return style;
    return this.variant(style, {
      numFmtId: this.dateFormatId(),
      applyNumberFormat: 1,
    });
  }

  private dateFormatId(): number {
    const code = "yyyy-mm-dd";
    const formats = this.list("numFmts");
    const items = formats.elements();
    const known = items.find((f) => f.get("formatCode") === code);
    const id = known?.int("numFmtId");
    if (id !== undefined) return id;
    const next = Math.max(
      FIRST_CUSTOM_FORMAT,
      ...items.map((f) => (f.int("numFmtId") ?? 0) + 1),
    );
    formats.add(formats.make("numFmt", { numFmtId: next, formatCode: code }));
    formats.set("count", items.length + 1);
    this.onChange();
    return next;
  }

  private solid(hex: string): number {
    const fill = this.root.make("fill");
    const pattern = fill.add(
      fill.make("patternFill", { patternType: "solid" }),
    );
    pattern.add(pattern.make("fgColor", { rgb: argb(hex) }));
    pattern.add(pattern.make("bgColor", { indexed: 64 }));
    return this.index("fills", fill);
  }

  withFill(style: number, hex: string): number {
    return this.variant(style, { fillId: this.solid(hex), applyFill: 1 });
  }

  /** The header look: bold on `fill` with a line under it. */
  header(fill: string): number {
    const xf = this.xf(0);
    const fonts = this.list("fonts");
    const font =
      fonts.elements()[xf?.int("fontId") ?? 0]?.clone() ??
      this.root.make("font");
    if (font.first("b") === undefined) font.children.unshift(font.make("b"));
    const border = this.root.make("border");
    for (const side of ["left", "right", "top"]) border.add(border.make(side));
    const bottom = border.add(border.make("bottom", { style: "thin" }));
    bottom.add(bottom.make("color", { rgb: "FF000000" }));
    border.add(border.make("diagonal"));
    return this.variant(0, {
      fontId: this.index("fonts", font),
      fillId: this.solid(fill),
      borderId: this.index("borders", border),
      applyFont: 1,
      applyFill: 1,
      applyBorder: 1,
    });
  }

  /** The differential format of a colour rule: a solid fill. */
  ruleFill(hex: string): number {
    const dxf = this.root.make("dxf");
    const fill = dxf.add(dxf.make("fill"));
    const pattern = fill.add(
      fill.make("patternFill", { patternType: "solid" }),
    );
    pattern.add(pattern.make("fgColor", { rgb: argb(hex) }));
    pattern.add(pattern.make("bgColor", { rgb: argb(hex) }));
    return this.index("dxfs", dxf);
  }

  /** The fill of a colour rule's format as `#RRGGBB`, or null. */
  ruleColor(dxf: number): string | null {
    const pattern = this.root
      .first("dxfs")
      ?.elements()
      [dxf]?.first("fill")
      ?.first("patternFill");
    // Excel reads the background of a rule's fill; other programs write both.
    return colorHex(
      pattern?.first("bgColor") ?? pattern?.first("fgColor"),
      this.theme,
    );
  }
}
