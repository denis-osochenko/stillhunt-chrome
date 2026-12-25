/** Renders date and time sections; serial 0 is 1899-12-30, or 1904-01-01 in the 1904 system. */

import { type DateCh, type Token, literal, unsupported } from "./tokens";

/** `m` is minutes when it follows an hour or comes before seconds, else month. */
export function resolveMinutes(tokens: Token[]): Token[] {
  return tokens.map((t, i) => {
    if (t.kind !== "date" || t.ch !== "month") return t;
    const before = tokens.slice(0, i).findLast((x) => x.kind !== "lit");
    const after = tokens.slice(i + 1).find((x) => x.kind !== "lit");
    const afterHour =
      (before?.kind === "date" && before.ch === "hour") ||
      (before?.kind === "elapsed" && before.ch === "hour");
    const beforeSecond = after?.kind === "date" && after.ch === "second";
    return afterHour || beforeSecond ? { ...t, ch: "minute" } : t;
  });
}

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
const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];
const DAY_MS = 86400000;

interface DateParts {
  year: number;
  month: number;
  day: number;
  weekday: number;
}

const partsOf = (d: Date): DateParts => ({
  year: d.getUTCFullYear(),
  month: d.getUTCMonth(),
  day: d.getUTCDate(),
  weekday: d.getUTCDay(),
});

/** The calendar date of a whole serial day, with Excel's 1900 quirks. */
function serialDate(days: number, date1904: boolean): DateParts {
  if (date1904) return partsOf(new Date(Date.UTC(1904, 0, 1) + days * DAY_MS));
  // Excel's 29 February 1900 does not exist; it is a Wednesday.
  if (days === 60) return { year: 1900, month: 1, day: 29, weekday: 3 };
  const base = days < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30);
  return partsOf(new Date(base + days * DAY_MS));
}

export function renderDate(
  abs: number,
  tokens: Token[],
  date1904: boolean,
): string {
  if (tokens.some((t) => t.kind === "digit" || t.kind === "exp"))
    throw unsupported();
  const totalMs = Math.round(abs * DAY_MS);
  const days = Math.floor(totalMs / DAY_MS);
  const dayMs = totalMs - days * DAY_MS;
  const date = serialDate(days, date1904);
  const hour = Math.floor(dayMs / 3600000);
  const minute = Math.floor(dayMs / 60000) % 60;
  const second = Math.floor(dayMs / 1000) % 60;
  const millis = dayMs % 1000;
  const totals = {
    hour: Math.floor(totalMs / 3600000),
    minute: Math.floor(totalMs / 60000),
    second: Math.floor(totalMs / 1000),
  };
  const twelveHour = tokens.some((t) => t.kind === "ampm");
  const pad = (v: number, n: number): string => String(v).padStart(n, "0");

  return tokens
    .map((t): string => {
      switch (t.kind) {
        case "lit":
        case "slash":
        case "pct":
        case "point":
        case "comma":
          return literal(t);
        case "ampm":
          return (hour < 12 ? "A" : "P") + (t.long ? "M" : "");
        case "frac":
          return `.${pad(millis, 3).slice(0, t.n)}`;
        case "elapsed":
          return pad(totals[t.ch], t.n);
        case "date":
          return dateField(t.ch, t.n);
        default:
          return "";
      }
    })
    .join("");

  function dateField(ch: DateCh, n: number): string {
    const { month } = date;
    switch (ch) {
      case "year":
        return n === 2 ? pad(date.year % 100, 2) : pad(date.year, 4);
      case "month":
        if (n <= 2) return pad(month + 1, n);
        {
          const name = MONTHS[month] ?? "";
          return n === 3 ? name.slice(0, 3) : n === 4 ? name : name.slice(0, 1);
        }
      case "minute":
        return pad(minute, n);
      case "day": {
        const weekday = WEEKDAYS[date.weekday] ?? "";
        if (n <= 2) return pad(date.day, n);
        return n === 3 ? weekday.slice(0, 3) : weekday;
      }
      case "hour":
        return pad(twelveHour ? hour % 12 || 12 : hour, n);
      case "second":
        return pad(second, n);
    }
  }
}
