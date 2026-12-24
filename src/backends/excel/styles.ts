/** `styles.xml`: read fills and number formats, and add the few formats the tracker needs. */
import type { XmlElement } from "./xml";

const FIRST_CUSTOM_FORMAT = 164;
export const DATE_FORMAT = "yyyy-mm-dd";
/** The grey of the header row, as in a tracker on Google Sheets. */
const HEADER_FILL = "FFF1F3F4";

/** Built-in number formats, only the ones whose text we show differently from a plain number. */
const BUILT_IN: Record<number, string> = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  37: "#,##0",
  38: "#,##0",
  39: "#,##0.00",
  40: "#,##0.00",
  14: "yyyy-mm-dd",
  15: "yyyy-mm-dd",
  16: "yyyy-mm-dd",
  17: "yyyy-mm-dd",
  18: "h:mm",
  19: "h:mm",
  20: "h:mm",
  21: "h:mm",
  22: "yyyy-mm-dd h:mm",
  45: "h:mm",
  46: "h:mm",
  47: "h:mm",
};
/** Date formats whose look depends on the language of Excel. */
const isLocalDate = (id: number): boolean =>
  (id >= 27 && id <= 36) || (id >= 50 && id <= 58);

/** What style 0 is made of, the look of every cell without a style of its own. */
export function basicStyles(root: XmlElement): XmlElement[] {
  const make = root.make.bind(root);
  const list = (name: string, ...items: XmlElement[]): XmlElement =>
    make(name, { count: items.length }, items);
  const fill = (patternType: string): XmlElement =>
    make("fill", {}, [make("patternFill", { patternType })]);
  const xf = { numFmtId: 0, fontId: 0, fillId: 0, borderId: 0 };
  const sides = ["left", "right", "top", "bottom", "diagonal"];
  return [
    list(
      "fonts",
      make("font", {}, [
        make("sz", { val: 11 }),
        make("name", { val: "Calibri" }),
        make("family", { val: 2 }),
      ]),
    ),
    // Excel reserves the first two fills.
    list("fills", fill("none"), fill("gray125")),
    list(
      "borders",
      make(
        "border",
        {},
        sides.map((s) => make(s)),
      ),
    ),
    list("cellStyleXfs", make("xf", xf)),
    list("cellXfs", make("xf", { ...xf, xfId: 0 })),
  ];
}

const STYLES_ORDER = [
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

/** The colour palette of the old file format; a cell may still name its colour by number. */
const INDEXED =
  "000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 000000 FFFFFF FF0000 00FF00 0000FF FFFF00 FF00FF 00FFFF 800000 008000 000080 808000 800080 008080 C0C0C0 808080 9999FF 993366 FFFFCC CCFFFF 660066 FF8080 0066CC CCCCFF 000080 FF00FF FFFF00 00FFFF 800080 800000 008080 0000FF 00CCFF CCFFFF CCFFCC FFFF99 99CCFF FF99CC CC99FF FFCC99 3366FF 33CCCC 99CC00 FFCC00 FF9900 FF6600 666699 969696 003366 339966 003300 333300 993300 993366 333399 333333".split(
    " ",
  );

/** Lightens (or darkens, below 0) a colour as Excel does for a theme tint. */
function tinted(hex: string, tint: number): string {
  if (tint === 0) return hex;
  const [r, g, b] = [0, 2, 4].map(
    (i) => parseInt(hex.slice(i, i + 2), 16) / 255,
  ) as [number, number, number];
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l0 = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l0 - 1));
  const h =
    d === 0
      ? 0
      : max === r
        ? ((g - b) / d + 6) % 6
        : max === g
          ? (b - r) / d + 2
          : (r - g) / d + 4;
  const l = tint < 0 ? l0 * (1 + tint) : l0 * (1 - tint) + tint;
  const c = (1 - Math.abs(2 * l - 1)) * s;
  const channel = (n: number): string => {
    // The standard HSL to RGB step for one channel.
    const k = (n + h) % 6;
    const v = l - c / 2 + c * Math.max(0, Math.min(1, Math.abs(k - 3) - 1));
    return Math.round(v * 255)
      .toString(16)
      .padStart(2, "0");
  };
  return (channel(0) + channel(4) + channel(2)).toUpperCase();
}

export class Styles {
  private readonly themeColors: string[];

  constructor(
    readonly root: XmlElement,
    theme: XmlElement | undefined,
    /** Called when something was added. */
    private readonly onChange: () => void,
  ) {
    const scheme = [...(theme?.descendants() ?? [])].find(
      (e) => e.local === "clrScheme",
    );
    const listed = (scheme?.elements() ?? []).map((c) => {
      const color = c.elements()[0];
      return (color?.get("lastClr") ?? color?.get("val") ?? "").toUpperCase();
    });
    // The file lists dark before light; cells count light first.
    const [d1 = "", l1 = "", d2 = "", l2 = "", ...accents] = listed;
    this.themeColors = [l1, d1, l2, d2, ...accents];
  }

  private list(name: string): XmlElement {
    let el = this.root.child(name);
    if (el === undefined) {
      el = this.root.make(name, { count: 0 });
      const after = STYLES_ORDER.slice(STYLES_ORDER.indexOf(name) + 1);
      const at = this.root.children.findIndex(
        (c) => typeof c !== "string" && after.includes(c.local),
      );
      if (at < 0) this.root.children.push(el);
      else this.root.children.splice(at, 0, el);
    }
    return el;
  }

  /** Gives a file without styles its plain style 0 first, so that a style we add does not become it. */
  private seed(): void {
    for (const basic of basicStyles(this.root)) {
      const list = this.list(basic.local);
      if (list.elements().length > 0) continue;
      list.children = basic.children;
      list.set("count", basic.elements().length);
    }
  }

  /** The index of an entry equal to `item` in a list, added when there is none. */
  private indexOf(list: string, item: XmlElement): number {
    this.seed();
    const el = this.list(list);
    const items = el.elements();
    const text = item.toString();
    const known = items.findIndex((e) => e.toString() === text);
    if (known >= 0) return known;
    el.children.push(item);
    el.set("count", items.length + 1);
    this.onChange();
    return items.length;
  }

  private xf(style: number): XmlElement | undefined {
    return this.root.child("cellXfs")?.elements("xf")[style];
  }

  /** A copy of a cell style with some attributes replaced; style 0 when it does not exist. */
  private variant(
    style: number,
    change: Record<string, string | number>,
  ): number {
    this.seed();
    const xf = ((this.xf(style) ?? this.xf(0)) as XmlElement).clone();
    for (const [k, v] of Object.entries(change)) xf.set(k, v);
    return this.indexOf("cellXfs", xf);
  }

  /** `#RRGGBB` of a colour element, or null for none, automatic or unknown. */
  private color(el: XmlElement | undefined): string | null {
    if (el === undefined) return null;
    const theme = el.get("theme");
    const indexed = el.get("indexed");
    const hex =
      el.get("rgb")?.slice(-6) ??
      (theme !== undefined
        ? this.themeColors[Number(theme)]
        : indexed !== undefined
          ? INDEXED[Number(indexed)]
          : undefined);
    if (hex === undefined || !/^[0-9a-f]{6}$/i.test(hex)) return null;
    return "#" + tinted(hex.toUpperCase(), Number(el.get("tint") ?? 0));
  }

  /** The background a cell style paints, or null for none or white (which count as "not coloured"). */
  fillOf(style: number): string | null {
    const fill = this.root.child("fills")?.elements("fill")[
      Number(this.xf(style)?.get("fillId") ?? 0)
    ];
    const pattern = fill?.child("patternFill");
    const type = pattern?.get("patternType") ?? "none";
    if (type === "none") return null;
    const hex = this.color(pattern?.child("fgColor"));
    return hex === "#FFFFFF" ? null : hex;
  }

  /** The number format code of a cell style; "" for General. */
  formatOf(style: number): string {
    const id = Number(this.xf(style)?.get("numFmtId") ?? 0);
    const custom = this.root
      .child("numFmts")
      ?.elements("numFmt")
      .find((f) => Number(f.get("numFmtId")) === id);
    if (custom !== undefined) return custom.get("formatCode") ?? "";
    return isLocalDate(id) ? DATE_FORMAT : (BUILT_IN[id] ?? "");
  }

  /** The style with a date format; unchanged when it already shows dates. */
  asDate(style: number): number {
    if (isDateFormat(this.formatOf(style))) return style;
    const formats = this.list("numFmts");
    let id = formats
      .elements("numFmt")
      .find((f) => f.get("formatCode") === DATE_FORMAT)
      ?.get("numFmtId");
    if (id === undefined) {
      const ids = formats.elements().map((f) => Number(f.get("numFmtId")));
      id = String(Math.max(FIRST_CUSTOM_FORMAT - 1, ...ids) + 1);
      this.indexOf(
        "numFmts",
        this.root.make("numFmt", { numFmtId: id, formatCode: DATE_FORMAT }),
      );
    }
    return this.variant(style, { numFmtId: id, applyNumberFormat: 1 });
  }

  private solid(argb: string): number {
    const fill = this.root.make("fill");
    fill.children = [
      fill.make("patternFill", { patternType: "solid" }, [
        fill.make("fgColor", { rgb: argb }),
        fill.make("bgColor", { indexed: 64 }),
      ]),
    ];
    return this.indexOf("fills", fill);
  }

  /** The style painted with a `#RRGGBB` background. */
  withFill(style: number, hex: string): number {
    return this.variant(style, {
      fillId: this.solid("FF" + hex.slice(1).toUpperCase()),
      applyFill: 1,
    });
  }

  /** Bold on grey with a line below: the header row of every tab. */
  header(): number {
    this.seed();
    const plain = this.list("fonts").elements("font")[0] as XmlElement;
    const font = plain.clone();
    if (font.child("b") === undefined) font.children.unshift(font.make("b"));
    const border = this.root.make("border");
    border.children = [
      border.make("left"),
      border.make("right"),
      border.make("top"),
      border.make("bottom", { style: "thin" }, [
        border.make("color", { rgb: "FF000000" }),
      ]),
      border.make("diagonal"),
    ];
    return this.variant(0, {
      fontId: this.indexOf("fonts", font),
      fillId: this.solid(HEADER_FILL),
      borderId: this.indexOf("borders", border),
      applyFont: 1,
      applyFill: 1,
      applyBorder: 1,
    });
  }

  /** A conditional format that only paints the background. */
  paint(hex: string): number {
    const dxf = this.root.make("dxf");
    dxf.children = [
      dxf.make("fill", {}, [
        dxf.make("patternFill", { patternType: "solid" }, [
          dxf.make("bgColor", { rgb: "FF" + hex.slice(1).toUpperCase() }),
        ]),
      ]),
    ];
    return this.indexOf("dxfs", dxf);
  }

  /** The background a conditional format paints, or null. */
  paintOf(dxfId: number): string | null {
    const pattern = this.root
      .child("dxfs")
      ?.elements("dxf")
      [dxfId]?.child("fill")
      ?.child("patternFill");
    return (
      this.color(pattern?.child("bgColor")) ??
      this.color(pattern?.child("fgColor"))
    );
  }
}

/** Whether a number format code shows a date or a time. */
export function isDateFormat(code: string): boolean {
  const plain = code
    .replace(/"[^"]*"|\\.|_.|\*./g, "")
    .replace(/\[(?!h+\]|m+\]|s+\])[^\]]*\]/gi, "");
  return /[ymdhs]/i.test(plain) && !/general/i.test(plain);
}

/**
 * How a number looks in its cell, close enough to recognise it on a card:
 * dates and times, percent, decimals, thousands, and text around the number.
 */
export function formatNumber(value: number, code: string): string {
  const section = code.split(";")[0] ?? "";
  if (isDateFormat(section)) {
    const plain = section.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, "");
    const at = new Date(Math.round((value - 25569) * 86_400_000));
    if (Number.isNaN(at.getTime())) return String(value);
    const iso = at.toISOString();
    const day = /[yd]/i.test(plain) ? iso.slice(0, 10) : "";
    const time = /[hs]/i.test(plain) ? iso.slice(11, 16) : "";
    return `${day} ${time}`.trim();
  }
  // Text, `[$$-409]`, `[>1000]`, and the character after _ or * hold no digit places.
  const bare = section.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, (s) =>
    " ".repeat(s.length),
  );
  const digits = /[#0?][#0?,]*(?:\.([#0?]+))?/.exec(bare);
  if (digits === null || /general|E[+-]/i.test(bare)) return String(value);
  const percent = section.includes("%");
  const decimals = digits[1]?.length ?? 0;
  const least = digits[1]?.replace(/[#?]/g, "").length ?? 0;
  const shown = new Intl.NumberFormat("en-US", {
    minimumFractionDigits: least,
    maximumFractionDigits: Math.min(decimals, 20),
    useGrouping: digits[0].includes(","),
  }).format(percent ? value * 100 : value);
  const words = (s: string): string =>
    s
      .replace(/\[\$([^\]-]*)[^\]]*\]/g, "$1")
      .replace(/\[[^\]]*\]/g, "")
      .replace(/_.|\*./g, "")
      .replace(/\\(.)/g, "$1")
      .replace(/"/g, "");
  return (
    words(section.slice(0, digits.index)) +
    shown +
    words(section.slice(digits.index + digits[0].length))
  ).trim();
}
