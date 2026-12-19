import type { Cell } from "./parse";
import type { LocalDate } from "./types";

const DAY_MS = 86_400_000;
const EPOCH_UTC = Date.UTC(1899, 11, 30);
const pad = (n: number, w = 2): string => String(n).padStart(w, "0");

export function todayLocal(now: Date): LocalDate {
  return `${pad(now.getFullYear(), 4)}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function serialToLocalDate(serial: number): LocalDate {
  const d = new Date(EPOCH_UTC + Math.floor(serial) * DAY_MS);
  return `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
}

export function localDateToSerial(d: LocalDate): number {
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  return Math.round((Date.UTC(y, m - 1, day) - EPOCH_UTC) / DAY_MS);
}

/** The short month names, January first. */
export const MONTHS_SHORT = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

/**
 * `2026-12-16` -> `16 Dec`, or `16 Dec 2026` with `{ year: true }`; anything
 * that is not a `YYYY-MM-DD` date with a real month is returned unchanged.
 * Built from the string parts, never via Date (which would parse as UTC).
 */
export function formatDay(d: LocalDate, opts?: { year?: boolean }): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d);
  if (m === null) return d;
  const month = MONTHS_SHORT[Number(m[2]) - 1];
  if (month === undefined) return d;
  const year = opts?.year === true ? ` ${m[1]}` : "";
  return `${Number(m[3])} ${month}${year}`;
}

export function toLocalDate(v: Cell): LocalDate | undefined {
  if (typeof v === "number")
    return Number.isFinite(v) ? serialToLocalDate(v) : undefined;
  if (typeof v === "string") {
    const t = v.trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(t)) return undefined;
    // Reject impossible calendar dates: the constructed date must round-trip.
    const [y, m, d] = t.split("-").map(Number) as [number, number, number];
    const dt = new Date(Date.UTC(y, m - 1, d));
    const ok =
      dt.getUTCFullYear() === y &&
      dt.getUTCMonth() === m - 1 &&
      dt.getUTCDate() === d;
    return ok ? t : undefined;
  }
  return undefined;
}
