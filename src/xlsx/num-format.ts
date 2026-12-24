/** The text a number shows under its format code (excel LLD §4.3). */

const MONTHS = [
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
const DAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export const BUILTIN_FORMATS: Readonly<Record<number, string>> = {
  0: "General",
  1: "0",
  2: "0.00",
  3: "#,##0",
  4: "#,##0.00",
  9: "0%",
  10: "0.00%",
  11: "0.00E+00",
  12: "# ?/?",
  13: "# ??/??",
  14: "m/d/yyyy",
  15: "d-mmm-yy",
  16: "d-mmm",
  17: "mmm-yy",
  18: "h:mm AM/PM",
  19: "h:mm:ss AM/PM",
  20: "h:mm",
  21: "h:mm:ss",
  22: "m/d/yyyy h:mm",
  37: "#,##0;(#,##0)",
  38: "#,##0;[Red](#,##0)",
  39: "#,##0.00;(#,##0.00)",
  40: "#,##0.00;[Red](#,##0.00)",
  45: "mm:ss",
  46: "[h]:mm:ss",
  47: "mm:ss.0",
  49: "@",
};

const general = (n: number): string => String(Number(n.toPrecision(11)));

/** Splits on `;` outside quotes. */
function sections(code: string): string[] {
  const out = [""];
  let quoted = false;
  for (const c of code) {
    if (c === '"') quoted = !quoted;
    if (c === ";" && !quoted) out.push("");
    else out[out.length - 1] += c;
  }
  return out;
}

const bare = (code: string): string =>
  code.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, "");

/** Whether the code shows a date or a time. */
export function isDateFormat(code: string): boolean {
  const first = sections(code)[0] ?? "";
  return !/^general$/i.test(first) && /[ymdhs]/i.test(bare(first));
}

const DATE_TOKEN =
  /"([^"]*)"|\\(.)|(\[[^\]]*\])|(AM\/PM|A\/P)|(yyyy|yy|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s)|(.)/gi;

function formatDate(serial: number, code: string, date1904: boolean): string {
  const days = serial + (date1904 ? 1462 : 0);
  const at = new Date(
    Date.UTC(1899, 11, 30) + Math.round(days * 86_400) * 1000,
  );
  if (Number.isNaN(at.getTime())) return general(serial);
  const tokens = [...(sections(code)[0] ?? "").matchAll(DATE_TOKEN)];
  const twelve = tokens.some((t) => t[4] !== undefined);
  const pad = (n: number): string => String(n).padStart(2, "0");
  const units = tokens.map((t) => t[5]?.toLowerCase()).filter(Boolean);
  let unit = 0;
  let out = "";
  for (const [, quoted, escaped, bracket, half, token, other] of tokens) {
    if (quoted !== undefined) out += quoted;
    else if (escaped !== undefined) out += escaped;
    else if (bracket !== undefined) continue;
    else if (half !== undefined) {
      const pm = at.getUTCHours() >= 12;
      out += half.length > 3 ? (pm ? "PM" : "AM") : pm ? "P" : "A";
    } else if (token !== undefined) {
      const k = token.toLowerCase();
      // "m" means minutes next to hours or seconds, months elsewhere.
      const minutes =
        units[unit - 1]?.startsWith("h") === true ||
        units[unit + 1]?.startsWith("s") === true;
      unit++;
      const month = at.getUTCMonth();
      const day = at.getUTCDay();
      const hours = at.getUTCHours();
      const h = twelve ? hours % 12 || 12 : hours;
      if (k === "yyyy") out += at.getUTCFullYear();
      else if (k === "yy") out += pad(at.getUTCFullYear() % 100);
      else if ((k === "m" || k === "mm") && minutes)
        out += k === "mm" ? pad(at.getUTCMinutes()) : at.getUTCMinutes();
      else if (k === "mmmm") out += MONTHS[month];
      else if (k === "mmm") out += MONTHS[month]?.slice(0, 3);
      else if (k === "mm") out += pad(month + 1);
      else if (k === "m") out += month + 1;
      else if (k === "dddd") out += DAYS[day];
      else if (k === "ddd") out += DAYS[day]?.slice(0, 3);
      else if (k === "dd") out += pad(at.getUTCDate());
      else if (k === "d") out += at.getUTCDate();
      else if (k === "hh") out += pad(h);
      else if (k === "h") out += h;
      else if (k === "ss") out += pad(at.getUTCSeconds());
      else out += at.getUTCSeconds();
    } else out += other;
  }
  return out;
}

const NUMBER_TOKEN =
  /"([^"]*)"|\\(.)|\[\$([^\]-]*)[^\]]*\]|(\[[^\]]*\])|_.|\*.|([#0?][#0?,]*(?:\.[#0?]*)?)|(.)/g;

/** Fixed decimals, thousands, percent and currency; null for anything else. */
function formatFixed(value: number, section: string): string | null {
  let before = "";
  let after = "";
  let core: string | undefined;
  let scale = 1;
  for (const m of section.matchAll(NUMBER_TOKEN)) {
    const [all, quoted, escaped, currency, bracket, digits, other] = m;
    let literal = "";
    if (digits !== undefined) {
      if (core !== undefined) return null;
      core = digits;
      continue;
    }
    if (quoted !== undefined) literal = quoted;
    else if (escaped !== undefined) literal = escaped;
    else if (currency !== undefined) literal = currency;
    else if (bracket !== undefined) continue;
    else if (all.startsWith("_")) literal = " ";
    else if (other === "%") {
      scale *= 100;
      literal = "%";
    } else if (other !== undefined) {
      if (!"$€£¥₴₹ +-():".includes(other)) return null;
      literal = other;
    }
    if (core === undefined) before += literal;
    else after += literal;
  }
  if (core === undefined) return null;
  const [whole = "", fraction = ""] = core.split(".");
  const decimals = fraction.length;
  const least = fraction.replace(/[^0]/g, "").length;
  let [int = "0", dec = ""] = (value * scale).toFixed(decimals).split(".");
  while (dec.length > least && dec.endsWith("0")) dec = dec.slice(0, -1);
  int = int.padStart(whole.replace(/[^0]/g, "").length, "0");
  if (/[#0?],[#0?]/.test(whole))
    int = int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${before}${int}${dec === "" ? "" : `.${dec}`}${after}`.trim();
}

export function formatNumber(
  value: number,
  code: string,
  date1904 = false,
): string {
  if (isDateFormat(code)) return formatDate(value, code, date1904);
  const parts = sections(code);
  const negative = value < 0 && parts.length > 1;
  const zero = value === 0 && parts.length > 2;
  const section = parts[zero ? 2 : negative ? 1 : 0] ?? "";
  if (/^(general|@)?$/i.test(section.trim())) return general(value);
  const out = formatFixed(Math.abs(value), section);
  if (out === null) return general(value);
  return value < 0 && !negative && /[1-9]/.test(out) ? `-${out}` : out;
}
