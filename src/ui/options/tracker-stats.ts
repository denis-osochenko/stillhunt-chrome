import { fold } from "../../tracker/keys";
import type { TrackerRow } from "../../tracker/types";

const plural = (n: number, one: string, many: string): string =>
  `${n} ${n === 1 ? one : many}`;

/** "Tracking N jobs at M companies.", or null for an empty tracker. Companies match ignoring case and extra spaces; blank ones are not counted. */
export function trackingSummary(rows: readonly TrackerRow[]): string | null {
  if (rows.length === 0) return null;
  const companies = new Set(
    rows.map((r) => fold(r.company)).filter((c) => c !== ""),
  );
  return `Tracking ${plural(rows.length, "job", "jobs")} at ${plural(companies.size, "company", "companies")}.`;
}
