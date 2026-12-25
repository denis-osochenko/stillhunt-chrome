/**
 * Turns a stored number and its Excel format code into the text Excel shows
 * in the en-US locale. Codes are split into sections, each section is
 * tokenised, then rendered as a date, a number or General. Anything outside
 * the supported subset falls back to the General text; nothing throws.
 */

import { renderDate, resolveMinutes } from "./date";
import {
  type Token,
  isDateToken,
  literal,
  splitSections,
  tokenize,
  unsupported,
} from "./tokens";

const BUILTIN = new Map<number, string>([
  [0, "General"],
  [1, "0"],
  [2, "0.00"],
  [3, "#,##0"],
  [4, "#,##0.00"],
  [9, "0%"],
  [10, "0.00%"],
  [11, "0.00E+00"],
  [12, "# ?/?"],
  [13, "# ??/??"],
  [14, "m/d/yyyy"],
  [15, "d-mmm-yy"],
  [16, "d-mmm"],
  [17, "mmm-yy"],
  [18, "h:mm AM/PM"],
  [19, "h:mm:ss AM/PM"],
  [20, "h:mm"],
  [21, "h:mm:ss"],
  [22, "m/d/yyyy h:mm"],
  [37, "#,##0 ;(#,##0)"],
  [38, "#,##0 ;[Red](#,##0)"],
  [39, "#,##0.00;(#,##0.00)"],
  [40, "#,##0.00;[Red](#,##0.00)"],
  [45, "mm:ss"],
  [46, "[h]:mm:ss"],
  [47, "mmss.0"],
  [48, "##0.0E+0"],
  [49, "@"],
]);

/** The format code of a built-in number format id; unknown ids are General. */
export function builtinFormat(id: number): string {
  return BUILTIN.get(id) ?? "General";
}

/** True when the first section of the code shows dates or times. */
export function isDateFormat(code: string): boolean {
  try {
    return tokenize(splitSections(code)[0] ?? "").some(isDateToken);
  } catch {
    return false;
  }
}

/** The text Excel shows for `value` under `code`; `date1904` picks the date system. */
export function formatNumber(
  value: number,
  code: string,
  date1904 = false,
): string {
  if (!Number.isFinite(value)) return String(value);
  try {
    return formatWithCode(value, code, date1904);
  } catch {
    return formatSigned(value, generalText);
  }
}

/** Formats with the sign of the value, using the section that value falls in. */
function formatWithCode(
  value: number,
  code: string,
  date1904: boolean,
): string {
  const sections = splitSections(code);
  const abs = Math.abs(value);
  let index = 0;
  if (value < 0 && sections.length > 1) index = 1;
  else if (value === 0 && sections.length > 2) index = 2;
  const tokens = tokenize(sections[index] ?? "");
  if (tokens.length === 0) throw unsupported();
  const sign = value < 0 && index === 0 ? "-" : "";
  if (tokens.some((t) => t.kind === "general")) {
    return (
      sign +
      tokens
        .map((t) => (t.kind === "general" ? generalText(abs) : literal(t)))
        .join("")
    );
  }
  if (tokens.some(isDateToken))
    return sign + renderDate(abs, resolveMinutes(tokens), date1904);
  return sign + renderNumber(abs, tokens);
}

function formatSigned(value: number, text: (abs: number) => string): string {
  return (value < 0 ? "-" : "") + text(Math.abs(value));
}

/** Splits a decimal into its shortest digits and the position of the decimal point. */
function decimalDigits(abs: number): { digits: string; point: number } {
  const [mantissa = "", exp = ""] = abs.toExponential().split("e");
  return { digits: mantissa.replace(".", ""), point: Number(exp) + 1 };
}

/**
 * `abs` rounded half away from zero to `decimals` places, after moving the
 * decimal point `shift` places, as fixed text. Works on the decimal digits,
 * so 1.005 rounds to 1.01.
 */
function roundFixed(abs: number, decimals: number, shift: number): string {
  const { digits, point } = decimalDigits(abs);
  const keep = point + shift + decimals;
  const padded = digits.padEnd(Math.max(keep + 1, digits.length), "0");
  let units = keep > 0 ? BigInt(padded.slice(0, keep)) : 0n;
  if (keep >= 0 && (padded[keep] ?? "0") >= "5") units += 1n;
  const s = units.toString().padStart(decimals + 1, "0");
  return decimals > 0 ? `${s.slice(0, -decimals)}.${s.slice(-decimals)}` : s;
}

/** The General text: at most 11 significant digits, no trailing zeros. */
function generalText(abs: number): string {
  if (abs === 0) return "0";
  if (abs >= 1e11 || abs < 1e-4) {
    const [mantissa = "", exp = ""] = Number(abs.toPrecision(10))
      .toExponential()
      .split("e");
    return `${mantissa}E${exp.charAt(0)}${exp.slice(1).padStart(2, "0")}`;
  }
  const fixed = roundFixed(abs, 11 - decimalDigits(abs).point, 0);
  return fixed.includes(".")
    ? fixed.replace(/0+$/, "").replace(/\.$/, "")
    : fixed;
}

const isCore = (t: Token): boolean =>
  t.kind === "digit" || t.kind === "point" || t.kind === "comma";

function renderNumber(abs: number, tokens: Token[]): string {
  const expAt = tokens.findIndex((t) => t.kind === "exp");
  const mantissa = expAt < 0 ? tokens : tokens.slice(0, expAt);
  if (mantissa.some((t) => t.kind === "slash")) throw unsupported();

  const first = mantissa.findIndex(isCore);
  const last = mantissa.findLastIndex(isCore);
  const point = mantissa.findIndex((t) => t.kind === "point");
  const inInt = (i: number): boolean => point < 0 || i < point;
  const intDigits = mantissa.filter(
    (t, i) => t.kind === "digit" && inInt(i),
  ) as Extract<Token, { kind: "digit" }>[];
  const fracDigits = mantissa.filter(
    (t, i) => t.kind === "digit" && !inInt(i),
  ) as Extract<Token, { kind: "digit" }>[];
  // A comma between two integer digits groups thousands; any other comma scales by 1000.
  const isThousands = (i: number): boolean =>
    mantissa[i]?.kind === "comma" &&
    inInt(i) &&
    mantissa[i - 1]?.kind === "digit" &&
    mantissa[i + 1]?.kind === "digit";
  const thousands = mantissa.some((_, i) => isThousands(i));
  const scalingCommas = mantissa.filter(
    (t, i) => t.kind === "comma" && !isThousands(i),
  ).length;
  const percents = tokens.filter((t) => t.kind === "pct").length;
  let shift = 2 * percents - 3 * scalingCommas;

  let suffix: Token[] = [];
  let expText = "";
  if (expAt >= 0) {
    // Engineering-style codes (##0.0E+0) keep as many integer digits as they show.
    const n = Math.max(1, intDigits.length);
    const e = abs === 0 ? 0 : decimalDigits(abs).point - n;
    let end = expAt + 1;
    while (tokens[end]?.kind === "digit") end++;
    const exp = tokens[expAt] as Extract<Token, { kind: "exp" }>;
    const expDigits = end - expAt - 1;
    expText =
      exp.letter +
      (e < 0 ? "-" : exp.plus ? "+" : "") +
      String(Math.abs(e)).padStart(expDigits, "0");
    suffix = tokens.slice(end);
    shift -= e;
  }

  const fixed = roundFixed(abs, fracDigits.length, shift);
  const [intRaw = "", fracRaw = ""] = fixed.split(".");
  let intText = intRaw
    .replace(/^0+/, "")
    .padStart(intDigits.filter((t) => t.ch === "0").length, "0");
  if (thousands) intText = intText.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  let lastKept = -1;
  fracDigits.forEach((t, i) => {
    if (t.ch === "0" || fracRaw.charAt(i) !== "0") lastKept = i;
  });
  const frac = fracDigits
    .map((t, i) =>
      i <= lastKept ? fracRaw.charAt(i) : t.ch === "?" ? " " : "",
    )
    .join("");
  const core = intText + (point >= 0 ? `.${frac}` : "");

  let out = "";
  mantissa.forEach((t, i) => {
    if (i === first) out += core;
    else if (first >= 0 && i >= first && i <= last) {
      if (t.kind === "lit") out += t.text;
    } else out += literal(t);
  });
  return out + expText + suffix.map(literal).join("");
}
