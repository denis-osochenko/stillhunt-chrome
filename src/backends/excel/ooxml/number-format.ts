/**
 * Spreadsheet number formats: the text a cell shows for a number. Pure code,
 * no DOM and no Node API, so it runs in the service worker (excel LLD §2).
 * Dates are serial numbers counted from 1899-12-30 (day 0), in UTC; month and
 * day names are English and never come from the user's locale.
 */

import { splitSections, type Token, tokenize } from "./number-format-parse";

const BUILTIN: Record<number, string> = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  14: "m/d/yyyy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yyyy h:mm",
  37: "#,##0 ;(#,##0)",
  38: "#,##0 ;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mmss.0",
  48: "##0.0E+0",
  49: "@",
};

const MONTHS =
  "January February March April May June July August September October November December".split(
    " ",
  );
const DAYS = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(
  " ",
);
const EPOCH_MS = Date.UTC(1899, 11, 30);
const DAY_MS = 86_400_000;
/** The code of a built-in format id (0–49), undefined when there is none. */
export function builtinFormat(id: number): string | undefined {
  return BUILTIN[id];
}

/** Whether a code shows a date or a time. */
export function isDateFormat(code: string): boolean {
  try {
    return splitSections(code).some((section) =>
      tokenize(section).some((tok) => tok.t === "date" || tok.t === "elapsed"),
    );
  } catch {
    return false;
  }
}

/**
 * The text a cell shows for a number, given its format code. Never throws; a
 * code it cannot read falls back to General.
 */
export function formatNumber(value: number, code: string): string {
  try {
    if (!Number.isFinite(value) || isGeneral(code)) return general(value);
    const sections = splitSections(code).map(tokenize);
    if (sections.some(hasDateToken))
      return formatDate(value, sections[0] ?? []);
    return formatNumeric(value, sections);
  } catch {
    return general(value);
  }
}

function isGeneral(code: string): boolean {
  const trimmed = code.trim();
  return (
    trimmed === "" || trimmed.toLowerCase() === "general" || trimmed === "@"
  );
}

function general(value: number): string {
  return String(Number(value.toPrecision(15)));
}

function hasDateToken(section: Token[]): boolean {
  return section.some((tok) => tok.t === "date" || tok.t === "elapsed");
}

function formatNumeric(value: number, sections: Token[][]): string {
  let tokens: Token[] | undefined;
  let magnitude: number;
  let signed = false;
  if (sections.length === 1) {
    tokens = sections[0];
    magnitude = Math.abs(value);
    signed = value < 0;
  } else if (value > 0) {
    tokens = sections[0];
    magnitude = value;
  } else if (value < 0) {
    tokens = sections[1];
    magnitude = -value;
  } else {
    tokens = sections[2] ?? sections[0];
    magnitude = 0;
  }
  if (!tokens) throw new Error("no section");
  const { text, digits } = renderNumeric(magnitude, tokens);
  return signed && /[1-9]/.test(digits) ? `-${text}` : text;
}

/** One numeric section: the full text (literals included) and the digits alone, for the sign. */
function renderNumeric(
  magnitude: number,
  tokens: Token[],
): { text: string; digits: string } {
  if (tokens.some((tok) => tok.t === "lit" && tok.s === "/"))
    throw new Error("fraction");
  const slots = tokens
    .map((tok, index) => (tok.t === "digit" ? index : -1))
    .filter((index) => index >= 0);
  const first = slots[0] ?? -1;
  const last = slots[slots.length - 1] ?? -1;
  const literalBetween =
    first >= 0 && tokens.slice(first, last).some((tok) => tok.t === "lit");
  const percents = tokens.filter((tok) => tok.t === "pct").length;
  if (literalBetween) {
    if (tokens.some((tok) => tok.t === "dot" || tok.t === "comma"))
      throw new Error("literal between digits with decimals or thousands");
    const whole = String(Math.round(magnitude * 100 ** percents));
    if (!Number.isSafeInteger(Number(whole))) throw new Error("too large");
    return { text: placeDigits(tokens, whole), digits: whole };
  }
  const placeholder = tokens.some(
    (tok) => tok.t === "general" || tok.t === "text",
  );
  const body = placeholder
    ? general(magnitude * 100 ** percents)
    : numberText(magnitude, tokens);
  let out = "";
  let placed = false;
  for (const tok of tokens) {
    if (tok.t === "lit") out += tok.s;
    else if (tok.t === "pct") out += "%";
    else if (!placed && isNumberSlot(tok)) {
      out += body;
      placed = true;
    }
  }
  return { text: out, digits: body };
}

function isNumberSlot(tok: Token): boolean {
  return (
    tok.t === "digit" ||
    tok.t === "dot" ||
    tok.t === "general" ||
    tok.t === "text"
  );
}

/** Digits placed from the right into the digit placeholders; literals stay where they are. */
function placeDigits(tokens: Token[], digits: string): string {
  const slots = tokens
    .map((tok, index) => (tok.t === "digit" ? index : -1))
    .filter((index) => index >= 0);
  const pieces = new Map<number, string>();
  let rest = digits === "0" ? "" : digits;
  for (let k = slots.length - 1; k >= 0; k--) {
    const index = slots[k] as number;
    const tok = tokens[index];
    const zero = tok?.t === "digit" && tok.c === "0";
    if (k === 0 && rest !== "") {
      pieces.set(index, rest);
      rest = "";
    } else if (rest !== "") {
      pieces.set(index, rest.slice(-1));
      rest = rest.slice(0, -1);
    } else {
      pieces.set(index, zero ? "0" : "");
    }
  }
  return tokens
    .map((tok, index) => {
      if (tok.t === "lit") return tok.s;
      if (tok.t === "pct") return "%";
      return pieces.get(index) ?? "";
    })
    .join("");
}

/** The digits of a numeric section, rounded, scaled and grouped; literals are not included. */
function numberText(magnitude: number, tokens: Token[]): string {
  const dot = tokens.findIndex((tok) => tok.t === "dot");
  const intTokens = dot < 0 ? tokens : tokens.slice(0, dot);
  const decTokens = dot < 0 ? [] : tokens.slice(dot + 1);
  if (!tokens.some((tok) => tok.t === "digit")) return "";
  if (tokens.some((tok) => tok.t === "lit" && tok.s === "/"))
    throw new Error("fraction");

  const lastDigit = tokens.map((tok) => tok.t).lastIndexOf("digit");
  const trailingCommas = tokens
    .slice(lastDigit + 1)
    .filter((tok) => tok.t === "comma").length;
  const lastIntDigit = intTokens.map((tok) => tok.t).lastIndexOf("digit");
  const grouping =
    lastIntDigit > 0 &&
    intTokens.slice(0, lastIntDigit).some((tok) => tok.t === "comma");
  const percents = tokens.filter((tok) => tok.t === "pct").length;
  const scaled = (magnitude * 100 ** percents) / 1000 ** trailingCommas;

  const decimals = decTokens.filter((tok) => tok.t === "digit");
  const d = decimals.length;
  const minDecimals = decimals.map((tok) => tok.c).lastIndexOf("0") + 1;
  const intZeros = intTokens.filter(
    (tok) => tok.t === "digit" && tok.c === "0",
  ).length;

  const factor = 10 ** d;
  const rounded = Math.round(Number((scaled * factor).toPrecision(15)));
  if (!Number.isSafeInteger(rounded)) throw new Error("too large");
  const digits = String(rounded).padStart(d + 1, "0");
  let integer = digits.slice(0, digits.length - d).replace(/^0+/, "");
  integer = integer.padStart(intZeros, "0");
  if (grouping) integer = integer.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  let fraction = digits.slice(digits.length - d);
  while (fraction.length > minDecimals && fraction.endsWith("0")) {
    fraction = fraction.slice(0, -1);
  }
  return dot < 0 ? integer : `${integer}.${fraction}`;
}

function formatDate(value: number, tokens: Token[]): string {
  if (value < 0) throw new Error("date before 1899-12-30");
  const places = Math.max(
    0,
    ...tokens.map((tok) => (tok.t === "frac" ? tok.n : 0)),
  );
  const unit = 10 ** places;
  const scaledSeconds = Math.round(value * 86_400 * unit);
  const total = Math.floor(scaledSeconds / unit);
  const fractionDigits = String(scaledSeconds - total * unit).padStart(
    places,
    "0",
  );
  const dayNumber = Math.floor(total / 86_400);
  const secondOfDay = total - dayNumber * 86_400;
  const date = new Date(EPOCH_MS + dayNumber * DAY_MS);
  const hour24 = Math.floor(secondOfDay / 3600);
  const minute = Math.floor(secondOfDay / 60) % 60;
  const second = secondOfDay % 60;
  const twelveHour = tokens.some((tok) => tok.t === "ampm");

  const timeParts = tokens.filter(isTimePart);
  let out = "";
  let timeIndex = 0;
  for (const tok of tokens) {
    if (tok.t === "lit") out += tok.s;
    else if (tok.t === "comma") out += ",";
    else if (tok.t === "dot") out += ".";
    else if (tok.t === "frac") out += `.${fractionDigits.slice(0, tok.n)}`;
    else if (tok.t === "ampm") {
      const pm = hour24 >= 12;
      out += tok.short ? (pm ? "P" : "A") : pm ? "PM" : "AM";
    } else if (tok.t === "elapsed") {
      const units = tok.c === "h" ? 3600 : tok.c === "m" ? 60 : 1;
      out += pad(Math.floor(total / units), tok.n);
    } else if (tok.t === "date") {
      out += datePart(tok.c, tok.n, {
        date,
        hour: twelveHour ? hour24 % 12 || 12 : hour24,
        minute,
        second,
        isMinute: isMinuteToken(timeParts, timeIndex),
      });
    }
    if (isTimePart(tok)) timeIndex++;
  }
  return out;
}

function isTimePart(tok: Token): boolean {
  return tok.t === "date" || tok.t === "elapsed";
}

/** `m` is minutes when it follows an hour or comes before a second, otherwise month. */
function isMinuteToken(parts: Token[], index: number): boolean {
  const prev = parts[index - 1];
  const next = parts[index + 1];
  const prevIsHour =
    prev !== undefined && isTimePart(prev) && "c" in prev && prev.c === "h";
  const nextIsSecond =
    next !== undefined && isTimePart(next) && "c" in next && next.c === "s";
  return prevIsHour || nextIsSecond;
}

interface DateParts {
  date: Date;
  hour: number;
  minute: number;
  second: number;
  isMinute: boolean;
}

function datePart(code: string, n: number, p: DateParts): string {
  const month = MONTHS[p.date.getUTCMonth()] ?? "";
  switch (code) {
    case "y":
      return n <= 2
        ? pad(p.date.getUTCFullYear() % 100, 2)
        : pad(p.date.getUTCFullYear(), 4);
    case "m":
      if (n === 3) return month.slice(0, 3);
      if (n === 4) return month;
      if (n >= 5) return month.slice(0, 1);
      if (p.isMinute) return pad(p.minute, n);
      return pad(p.date.getUTCMonth() + 1, n);
    case "d":
      if (n === 3) return (DAYS[p.date.getUTCDay()] ?? "").slice(0, 3);
      if (n >= 4) return DAYS[p.date.getUTCDay()] ?? "";
      return pad(p.date.getUTCDate(), n);
    case "h":
      return pad(p.hour, n);
    case "s":
      return pad(p.second, n);
    default:
      throw new Error(`unknown date code ${code}`);
  }
}

function pad(value: number, width: number): string {
  return String(value).padStart(width, "0");
}
