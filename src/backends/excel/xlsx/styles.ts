/** Cell and rule formats of the workbook (`xl/styles.xml`). Formats are only ever added: an existing one may be shared by the user's cells. */
import { resolveColour } from "./colours";
import { builtinFormat, isDateFormat } from "./number-format";
import type { Package } from "./package";
import type { XmlElement } from "./xml";

/** The order the format fixes for the parts of a style sheet. */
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
/** What the first entries of a list must be: a cell without a style uses entry 0, and the first two fills are fixed. */
const FIRST_ENTRIES: Record<string, (list: XmlElement) => XmlElement[]> = {
  fonts: (l) => {
    const font = l.make("font");
    font.children.push(
      l.make("sz", { val: 11 }),
      l.make("name", { val: "Calibri" }),
    );
    return [font];
  },
  fills: (l) =>
    ["none", "gray125"].map((patternType) => {
      const fill = l.make("fill");
      fill.children.push(l.make("patternFill", { patternType }));
      return fill;
    }),
  borders: (l) => [l.make("border")],
  cellXfs: (l) => [
    l.make("xf", { numFmtId: 0, fontId: 0, fillId: 0, borderId: 0 }),
  ],
};
/** The first ID a workbook may give to a number format of its own. */
const FIRST_FORMAT = 164;

const source = (el: XmlElement): string => {
  const out: string[] = [];
  el.write(out);
  return out.join("");
};

const argb = (hex: string): string => `FF${hex.slice(1).toUpperCase()}`;

/** `clrScheme` lists dark before light; a `theme` attribute counts light first. */
function themeColours(root: XmlElement | undefined): string[] | undefined {
  const scheme = [...(root?.deep() ?? [])].find((e) => e.name === "clrScheme");
  const hex = scheme?.elements().map((e) => {
    const c = e.elements()[0];
    return `#${(c?.attr("lastClr") ?? c?.attr("val") ?? "").slice(-6)}`;
  });
  if (hex === undefined || hex.length < 12) return undefined;
  const [dark1, light1, dark2, light2, ...rest] = hex as [
    string,
    string,
    string,
    string,
    ...string[],
  ];
  return [light1, dark1, light2, dark2, ...rest];
}

export class Styles {
  private readonly theme: string[] | undefined;

  constructor(
    private readonly pkg: Package,
    /** Absent in a workbook without formats; `add` makes one when the first is needed. */
    private part: string | undefined,
    themePart: string | undefined,
    private readonly add: () => string,
  ) {
    this.theme = themePart ? themeColours(pkg.root(themePart)) : undefined;
  }

  private list(name: string): XmlElement[] {
    if (this.part === undefined) return [];
    return this.pkg.root(this.part).first(name)?.elements() ?? [];
  }

  private colour(el: XmlElement | undefined): string | null {
    if (el === undefined) return null;
    const number = (name: string): number | undefined => {
      const v = el.attr(name);
      return v === undefined ? undefined : Number(v);
    };
    const [theme, indexed, tint] = ["theme", "indexed", "tint"].map(number);
    // A workbook can replace the legacy palette.
    const own =
      indexed === undefined
        ? undefined
        : this.list("colors")
            .find((e) => e.name === "indexedColors")
            ?.elements()
            [indexed]?.attr("rgb");
    const rgb = el.attr("rgb") ?? own;
    return resolveColour(
      {
        ...(rgb !== undefined ? { rgb } : {}),
        ...(theme !== undefined ? { theme } : {}),
        ...(indexed !== undefined ? { indexed } : {}),
        ...(tint !== undefined ? { tint } : {}),
      },
      this.theme,
    );
  }

  /** The number format code of a cell's style. */
  numberFormat(style: number): string {
    const id = Number(this.list("cellXfs")[style]?.attr("numFmtId") ?? 0);
    const own = this.list("numFmts").find(
      (f) => Number(f.attr("numFmtId")) === id,
    );
    return own?.attr("formatCode") ?? builtinFormat(id);
  }

  /** The solid fill of a cell's style; null without one, and for white, which counts as no colour. */
  fill(style: number): string | null {
    const id = Number(this.list("cellXfs")[style]?.attr("fillId") ?? 0);
    const pattern = this.list("fills")[id]?.first("patternFill");
    if (pattern?.attr("patternType") !== "solid") return null;
    const hex = this.colour(pattern.first("fgColor"));
    return hex === "#FFFFFF" ? null : hex;
  }

  /** The fill colour of a rule's format. */
  ruleFill(dxf: number): string | null {
    const pattern = this.list("dxfs")[dxf]?.first("fill")?.first("patternFill");
    return this.colour(pattern?.first("bgColor") ?? pattern?.first("fgColor"));
  }

  /** The index of an equal entry of the list `name`, or of a new one. */
  private entry(name: string, build: (list: XmlElement) => XmlElement): number {
    this.part ??= this.add();
    let list = this.pkg.root(this.part).first(name);
    if (list !== undefined) {
      const text = source(build(list));
      const found = list.elements().findIndex((e) => source(e) === text);
      if (found >= 0) return found;
    }
    const root = this.pkg.edit(this.part);
    if (name in FIRST_ENTRIES)
      for (const [each, entries] of Object.entries(FIRST_ENTRIES)) {
        const there = root.first(each) ?? root.put(root.make(each), ORDER);
        if (there.elements().length > 0) continue;
        there.children.push(...entries(there));
        there.set("count", there.elements().length);
      }
    list = root.first(name) ?? root.put(root.make(name), ORDER);
    list.children.push(build(list));
    const count = list.elements().length;
    list.set("count", count);
    return count - 1;
  }

  /** A style like `style` with some attributes changed. */
  private derive(
    style: number,
    changes: Record<string, string | number>,
  ): number {
    return this.entry("cellXfs", (list) => {
      const xf =
        list.elements()[style]?.clone() ??
        list.make("xf", { numFmtId: 0, fontId: 0, fillId: 0, borderId: 0 });
      for (const [k, v] of Object.entries(changes)) xf.set(k, v);
      return xf;
    });
  }

  /** `style`, or one like it that shows a date. */
  asDate(style: number): number {
    if (isDateFormat(this.numberFormat(style))) return style;
    const code = "yyyy-mm-dd";
    const formats = this.list("numFmts");
    const known = formats.find((f) => f.attr("formatCode") === code);
    const id =
      known === undefined
        ? Math.max(
            FIRST_FORMAT - 1,
            ...formats.map((f) => Number(f.attr("numFmtId"))),
          ) + 1
        : Number(known.attr("numFmtId"));
    if (known === undefined)
      this.entry("numFmts", (l) =>
        l.make("numFmt", { numFmtId: id, formatCode: code }),
      );
    return this.derive(style, { numFmtId: id, applyNumberFormat: 1 });
  }

  /** `style` with a solid fill, or without one. */
  withFill(style: number, hex: string | null): number {
    const fillId =
      hex === null
        ? 0
        : this.entry("fills", (l) => {
            const fill = l.make("fill");
            const pattern = l.make("patternFill", { patternType: "solid" });
            pattern.children.push(
              l.make("fgColor", { rgb: argb(hex) }),
              l.make("bgColor", { indexed: 64 }),
            );
            fill.children.push(pattern);
            return fill;
          });
    return this.derive(style, { fillId, applyFill: 1 });
  }

  /** The header of a tab: bold on grey with a line below. */
  header(): number {
    const fontId = this.entry("fonts", (l) => {
      const font = l.elements()[0]?.clone() ?? l.make("font");
      font.children.unshift(l.make("b"));
      return font;
    });
    const borderId = this.entry("borders", (l) => {
      const border = l.make("border");
      const bottom = l.make("bottom", { style: "thin" });
      bottom.children.push(l.make("color", { auto: 1 }));
      border.children.push(
        l.make("left"),
        l.make("right"),
        l.make("top"),
        bottom,
        l.make("diagonal"),
      );
      return border;
    });
    const filled = this.withFill(0, "#F1F3F4");
    return this.derive(filled, {
      fontId,
      borderId,
      applyFont: 1,
      applyBorder: 1,
    });
  }

  /** The format of a colour rule that fills with `hex`. */
  ruleFormat(hex: string): number {
    return this.entry("dxfs", (l) => {
      const dxf = l.make("dxf");
      const fill = l.make("fill");
      const pattern = l.make("patternFill", { patternType: "solid" });
      pattern.children.push(
        l.make("fgColor", { rgb: argb(hex) }),
        l.make("bgColor", { rgb: argb(hex) }),
      );
      fill.children.push(pattern);
      dxf.children.push(fill);
      return dxf;
    });
  }
}
