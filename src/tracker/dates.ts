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
