import { localDateToSerial, serialToLocalDate } from "../../../tracker/dates";
import type { LocalDate } from "../../../tracker/types";
import type { DateFilter, Preset } from "./types";

// Board HLD §6: the date presets are pure; every computation runs on UTC
// components (serial days through src/tracker/dates), so no time zone can
// shift a day. `today` is always passed in.

/** An inclusive range of local dates. */
export interface DateRange {
  from: LocalDate;
  to: LocalDate;
}

const MONTHS = [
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

const PRESET_LABELS: Record<Exclude<Preset, "custom">, string> = {
  today: "Today",
  last7: "Last 7 days",
  last14: "Last 14 days",
  last30: "Last 30 days",
  last90: "Last 90 days",
  thisMonth: "This month",
  lastMonth: "Last month",
};

const pad = (n: number): string => String(n).padStart(2, "0");

function addDays(d: LocalDate, n: number): LocalDate {
  return serialToLocalDate(localDateToSerial(d) + n);
}

function yearMonth(d: LocalDate): { y: number; m: number } {
  const [y, m] = d.split("-").map(Number) as [number, number];
  return { y, m };
}

/**
 * The inclusive date range of a preset (board HLD §6). Month presets use the
 * local calendar. `custom` answers null unless both bounds are given; from > to
 * is swapped.
 */
export function rangeOf(
  preset: Preset,
  today: LocalDate,
  from?: LocalDate,
  to?: LocalDate,
): DateRange | null {
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "last7":
      return { from: addDays(today, -6), to: today };
    case "last14":
      return { from: addDays(today, -13), to: today };
    case "last30":
      return { from: addDays(today, -29), to: today };
    case "last90":
      return { from: addDays(today, -89), to: today };
    case "thisMonth": {
      const { y, m } = yearMonth(today);
      return { from: `${y}-${pad(m)}-01`, to: today };
    }
    case "lastMonth": {
      const { y, m } = yearMonth(today);
      const pm = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
      const lastDay = new Date(Date.UTC(pm.y, pm.m, 0)).getUTCDate();
      return {
        from: `${pm.y}-${pad(pm.m)}-01`,
        to: `${pm.y}-${pad(pm.m)}-${pad(lastDay)}`,
      };
    }
    case "custom": {
      if (from === undefined || to === undefined) return null;
      return from <= to ? { from, to } : { from: to, to: from };
    }
  }
}

/** The label a range shows in the date menu (board HLD §6). */
export function rangeLabel(range: DateRange): string {
  const a = yearMonth(range.from);
  const b = yearMonth(range.to);
  const dayA = Number(range.from.slice(8));
  const dayB = Number(range.to.slice(8));
  if (range.from === range.to) return `${dayA} ${MONTHS[a.m - 1]}`;
  if (a.y === b.y && a.m === b.m) {
    return `${dayA}–${dayB} ${MONTHS[a.m - 1]}`;
  }
  return `${dayA} ${MONTHS[a.m - 1]} – ${dayB} ${MONTHS[b.m - 1]}`;
}

/** The header button label of a date filter (board HLD §6, PRD §8.2). */
export function filterLabel(
  filter: DateFilter,
  staleDays: number,
  today: LocalDate,
): string {
  if (filter.kind === "any") return "Any date";
  if (filter.kind === "stale") return `⚠ No change ${staleDays}+ days`;
  const field = filter.field === "updated" ? "Updated" : "Added";
  let detail: string;
  if (filter.preset === "custom") {
    const range = rangeOf("custom", today, filter.from, filter.to);
    detail = range ? rangeLabel(range) : "Custom range";
  } else {
    detail = PRESET_LABELS[filter.preset];
  }
  return `${field} · ${detail}`;
}

/** Whether a date falls in the inclusive range; a missing date never does. */
export function inRange(
  date: LocalDate | undefined,
  range: DateRange,
): boolean {
  return date !== undefined && date >= range.from && date <= range.to;
}
