import type { JobCard } from "../sites/types";
import { rowKey, normalize } from "../tracker/keys";
import { currentLabel } from "../tracker/status";
import type { TrackerRow } from "../tracker/types";

/** The tracker fields the page reads; core never sees the rest of a row. */
export type PageRow = Pick<
  TrackerRow,
  "company" | "title" | "status" | "addedOn"
>;

export type Level = "strong" | "light" | "none";
export interface Classification {
  level: Level;
  reason: string | null;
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
];

/** Map of normalized company → its tracker rows (tracker order). */
export function buildIndex(rows: PageRow[]): Map<string, PageRow[]> {
  const index = new Map<string, PageRow[]>();
  for (const row of rows) {
    const key = normalize(row.company);
    if (!key) continue;
    const list = index.get(key);
    if (list) list.push(row);
    else index.set(key, [row]);
  }
  return index;
}

/** Most recent row by addedOn (YYYY-MM-DD sorts lexicographically); undated rows are oldest, ties keep order. */
function mostRecent(rows: PageRow[]): PageRow {
  let best = rows[0] as PageRow;
  for (const row of rows.slice(1)) {
    if (row.addedOn && (!best.addedOn || row.addedOn > best.addedOn))
      best = row;
  }
  return best;
}

/** 'YYYY-MM-DD' → 'd MMM', from the string parts (never via Date, which would parse as UTC). */
function formatDate(date: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${Number(m[3])} ${month}` : date;
}

const capitalize = (s: string): string =>
  s.charAt(0).toUpperCase() + s.slice(1);

function exactReason(row: PageRow, flags: string[]): string {
  const label = currentLabel(row.status);
  let reason = label ? `In tracker: ${label}` : "In tracker";
  if (row.addedOn) reason += ` · added ${formatDate(row.addedOn)}`;
  for (const f of flags) reason += ` · ${capitalize(f)}`;
  return reason;
}

function companyReason(rows: PageRow[]): string {
  const row = mostRecent(rows);
  const label = currentLabel(row.status);
  let reason = `Company in tracker: "${row.title}"`;
  if (label) reason += ` (${label})`;
  if (rows.length > 1) reason += ` +${rows.length - 1} more`;
  return reason;
}

export function classify(
  card: JobCard,
  index: Map<string, PageRow[]>,
): Classification {
  const companyRows = index.get(normalize(card.company)) ?? [];
  const key = rowKey(card.company, card.title);
  const exact = companyRows.filter((r) => rowKey(r.company, r.title) === key);
  // add-page HLD §4: a row with an empty Title blocks the whole company; an exact row wins.
  const companyOnly = companyRows.filter((r) => normalize(r.title) === "");

  if (exact.length)
    return {
      level: "strong",
      reason: exactReason(mostRecent(exact), card.flags),
    };
  if (companyOnly.length)
    return {
      level: "strong",
      reason: exactReason(mostRecent(companyOnly), card.flags),
    };
  if (card.flags.length)
    return {
      level: "strong",
      reason: `${card.flags.map(capitalize).join(" · ")} on LinkedIn`,
    };
  if (companyRows.length)
    return { level: "light", reason: companyReason(companyRows) };
  return { level: "none", reason: null };
}
