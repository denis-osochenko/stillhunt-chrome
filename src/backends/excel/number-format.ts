/** How a number cell reads on screen, for the common number formats. */
import { serialToLocalDate, MONTHS_SHORT } from "@/tracker/dates";

/** The format without quoted text, escapes and [..] blocks: only its codes. */
const codes = (format: string): string =>
  format.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, "");

export const isDateFormat = (format: string): boolean =>
  format !== "General" && /[ymdhs]/i.test(codes(format));

const pad = (n: number): string => String(n).padStart(2, "0");

function formatDate(serial: number, format: string): string {
  const [y, m, d] = serialToLocalDate(serial).split("-").map(Number) as [
    number,
    number,
    number,
  ];
  const seconds = Math.round((serial - Math.floor(serial)) * 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  let afterHour = false;
  const hasDate = /[yd]|mmm/i.test(codes(format));
  return format
    .replace(/\[\$[^\]]*\]/g, "")
    .split(";", 1)
    .join("")
    .replace(/"([^"]*)"|\\(.)|y+|m+|d+|h+|s+|AM\/PM/gi, (t, quoted, esc) => {
      if (quoted !== undefined) return quoted as string;
      if (esc !== undefined) return esc as string;
      const c = t.charAt(0).toLowerCase();
      if (c === "y") return t.length > 2 ? String(y) : pad(y % 100);
      if (c === "d") return t.length === 1 ? String(d) : pad(d);
      if (c === "h") {
        afterHour = true;
        return t.length === 1 ? String(hours) : pad(hours);
      }
      if (c === "s") return pad(seconds % 60);
      if (c === "a") return hours < 12 ? "AM" : "PM";
      // "m" means minutes after hours, and in a time-only format.
      if (t.length <= 2 && (afterHour || !hasDate))
        return pad(Math.floor(seconds / 60) % 60);
      if (t.length >= 3) return MONTHS_SHORT[m - 1] as string;
      return t.length === 1 ? String(m) : pad(m);
    });
}

export function formatNumber(value: number, format: string): string {
  if (format === "General" || format === "@") return String(value);
  if (isDateFormat(format)) return formatDate(value, format);
  const sections = format.split(";");
  const negative = value < 0 && sections.length > 1;
  const section = (negative ? sections[1] : sections[0]) as string;
  const literal = (s: string) =>
    s
      .replace(/\[\$([^\]-]*)[^\]]*\]/g, "$1")
      .replace(/\[[^\]]*\]|_.|\*./g, "")
      .replace(/"([^"]*)"|\\(.)/g, "$1$2");
  // Digit places, not the digits inside quotes or [..] (such as a locale id).
  const mask = section.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, (t) =>
    " ".repeat(t.length),
  );
  const m = /[#0?][#0?,]*(\.[#0?]+)?/.exec(mask);
  if (!m) return String(value);
  const decimals = m[1]?.length ? m[1].length - 1 : 0;
  const required = (m[1]?.match(/0/g) ?? []).length;
  const percent = codes(section).includes("%");
  const n = Math.abs(value) * (percent ? 100 : 1);
  const digits = n.toLocaleString("en-US", {
    useGrouping: m[0].includes(","),
    minimumFractionDigits: required,
    maximumFractionDigits: decimals,
  });
  const sign = value < 0 && !negative ? "-" : "";
  return (
    sign +
    literal(section.slice(0, m.index)) +
    digits +
    literal(section.slice(m.index + m[0].length))
  );
}
