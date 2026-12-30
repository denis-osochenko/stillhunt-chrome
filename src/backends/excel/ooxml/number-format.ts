/**
 * The text a number cell shows, for the common number formats. A format that
 * is not understood shows the plain number.
 */
import { MONTHS_SHORT, serialToLocalDate } from "@/tracker/dates";

/** Built-in format codes by id (ECMA-376 18.8.30), with ISO dates for the ones that follow the system's locale. */
export const BUILT_IN_FORMATS: Record<number, string> = {
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  5: '"$"#,##0',
  6: '"$"#,##0',
  7: '"$"#,##0.00',
  8: '"$"#,##0.00',
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  14: "yyyy-mm-dd",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "yyyy-mm-dd h:mm",
  37: "#,##0",
  38: "#,##0",
  39: "#,##0.00",
  40: "#,##0.00",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mm:ss.0",
  49: "@",
};

const MONTHS_LONG = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const DAYS_LONG = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const DAY_SECONDS = 86_400;

type Token = { literal: string } | { code: string };

/** One section of a format as literals and codes; colours, conditions, fills and paddings are dropped. */
function tokens(section: string): Token[] {
  const out: Token[] = [];
  const parts = section.matchAll(
    /"([^"]*)"|\\(.)|_.|\*.|\[\$([^\]-]*)[^\]]*\]|(\[(?:h+|m+|s+)\])|\[[^\]]*\]|(AM\/PM|A\/P|General|y+|m+|d+|h+|s+(?:\.0+)?|[0#?][0#?,.]*(?:E[+-]0+)?|%|@)|(.)/gi,
  );
  for (const m of parts) {
    const literal = m[1] ?? m[2] ?? m[3] ?? m[6];
    const code = m[4] ?? m[5];
    if (code !== undefined) out.push({ code });
    else if (literal !== undefined) out.push({ literal });
  }
  return out;
}

const sections = (code: string): string[] =>
  (code.match(/(?:"[^"]*"|\\.|[^;])+/g) ?? []).slice(0, 4);

const isDateToken = (t: Token): boolean =>
  "code" in t && /^(?:[ymdhs]|\[[hms])/i.test(t.code);

export function isDateFormat(code: string): boolean {
  return (
    tokens(sections(code)[0] ?? "").filter(
      (t) => isDateToken(t) && "code" in t && /^[ymd]/i.test(t.code),
    ).length > 0
  );
}

const pad = (n: number, w: number): string => String(n).padStart(w, "0");

function formatDate(serial: number, parts: Token[]): string {
  const seconds = Math.round((serial - Math.floor(serial)) * DAY_SECONDS);
  const day = Math.floor(serial) + (seconds === DAY_SECONDS ? 1 : 0);
  const time = seconds % DAY_SECONDS;
  const [year = 0, month = 1, date = 1] = serialToLocalDate(day)
    .split("-")
    .map(Number);
  const half = parts.some((t) => "code" in t && /^A/i.test(t.code));
  const hours = Math.floor(time / 3600);
  const minutes = Math.floor(time / 60) % 60;
  // `m` is minutes next to hours or seconds, months otherwise.
  const codes = parts.flatMap((t) => ("code" in t ? [t.code] : []));
  let n = -1;
  return parts
    .map((t) => {
      if ("literal" in t) return t.literal;
      n++;
      const c = t.code.toLowerCase();
      const w = c.length;
      if (c.startsWith("y")) return w <= 2 ? pad(year % 100, 2) : String(year);
      if (c.startsWith("d")) {
        if (w <= 2) return pad(date, w);
        const name = DAYS_LONG[(((day - 1) % 7) + 7) % 7] as string;
        return w === 3 ? name.slice(0, 3) : name;
      }
      if (c.startsWith("m")) {
        const isMinute =
          /^\[?h/i.test(codes[n - 1] ?? "") || /^s/i.test(codes[n + 1] ?? "");
        if (isMinute) return pad(minutes, w);
        if (w <= 2) return pad(month, w);
        const short = MONTHS_SHORT[month - 1] as string;
        const long = MONTHS_LONG[month - 1] as string;
        return w === 3 ? short : w === 5 ? long.slice(0, 1) : long;
      }
      if (c.startsWith("h")) return pad(half ? hours % 12 || 12 : hours, w);
      if (c.startsWith("s")) return pad(time % 60, Math.min(w, 2));
      if (c.startsWith("[h")) return String(Math.floor(serial * 24 + 1e-9));
      if (c.startsWith("[m")) return String(Math.floor(serial * 1440 + 1e-6));
      if (c.startsWith("[s")) return String(Math.round(serial * DAY_SECONDS));
      if (c.startsWith("a")) return hours < 12 ? "AM" : "PM";
      return t.code;
    })
    .join("");
}

function formatDigits(value: number, code: string): string {
  if (/E/i.test(code)) {
    const decimals = /\.([0#?]*)/.exec(code)?.[1]?.length ?? 0;
    const [mantissa, exponent = "+0"] = value
      .toExponential(decimals)
      .split("e");
    return `${mantissa}E${exponent[0]}${exponent.slice(1).padStart(2, "0")}`;
  }
  // Commas at the end divide by a thousand each.
  const scale = /,+(?=\.|$)/.exec(code)?.[0].length ?? 0;
  const [whole = "", fraction = ""] = code.replace(/,+(?=\.|$)/, "").split(".");
  const scaled = value / 1000 ** scale;
  const required = fraction.replace(/[^0]/g, "").length;
  let [int = "0", dec = ""] = scaled.toFixed(fraction.length).split(".");
  while (dec.length > required && dec.endsWith("0")) dec = dec.slice(0, -1);
  int = int.padStart(whole.replace(/[^0]/g, "").length, "0");
  if (int === "0" && !whole.includes("0")) int = "";
  if (/,\S/.test(whole)) int = int.replace(/\B(?=(\d{3})+$)/g, ",");
  return dec === "" ? int : `${int}.${dec}`;
}

/** A number in the General format: up to 11 significant digits. */
export const general = (value: number): string =>
  String(Number(value.toPrecision(11)));

export function formatNumber(value: number, code: string): string {
  const list = sections(code);
  const first = list[0] ?? "General";
  // The second section shows negative numbers without their sign, the third shows zero.
  const section =
    value < 0 && list[1] !== undefined
      ? list[1]
      : value === 0 && list[2] !== undefined
        ? list[2]
        : first;
  const parts = tokens(section);
  if (parts.some(isDateToken))
    return value < 0 ? general(value) : formatDate(value, parts);
  if (parts.some((t) => "code" in t && t.code === "@")) return general(value);
  const digits = parts.filter((t) => "code" in t && /^[0#?]/.test(t.code));
  const isGeneral = parts.some((t) => "code" in t && /^general$/i.test(t.code));
  if (digits.length > 1 || section.includes("/")) return general(value);
  if (digits.length === 0 && !isGeneral && section === first)
    return general(value);
  const percent = parts.filter((t) => "code" in t && t.code === "%").length;
  const size = Math.abs(value) * 100 ** percent;
  const sign = value < 0 && section === first ? "-" : "";
  return (
    sign +
    parts
      .map((t) => {
        if ("literal" in t) return t.literal;
        if (t.code === "%") return "%";
        return /^general$/i.test(t.code)
          ? general(size)
          : formatDigits(size, t.code);
      })
      .join("")
  ).trim();
}
