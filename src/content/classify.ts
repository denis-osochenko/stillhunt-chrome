import type { JobCard, JobFlag, SiteAdapter } from "@/sites/types";
import { rowKey, normalize } from "@/tracker/keys";
import { currentLabel } from "@/tracker/status";
import { toneKey, type Tone } from "@/tracker/tone";
import type { TrackerRow } from "@/tracker/types";

/** The tracker fields the page reads; content never sees the rest of a row. */
export type PageRow = Pick<
  TrackerRow,
  "company" | "title" | "status" | "addedOn"
>;

export type Level = "strong" | "light" | "none";
/** The split chip: `status` on the left (tinted), `details` on the right. */
export interface Badge {
  status: string;
  /** "" = no right part. */
  details: string;
  /** null = neutral. */
  tone: Tone | null;
  kind: "tracked" | "company" | "site";
}
export type Tones = Record<string, Tone>;
export interface Classification {
  level: Level;
  /** The full sentence: accessibility text and change detection. */
  reason: string | null;
  badge: Badge | null;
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

/** The site's name and how it words its card flags. */
export interface SiteText {
  name: string;
  flagLabel(flag: JobFlag): string;
}

/** Default label for a flag: the flag, capitalised. */
export function siteText(
  adapter: Pick<SiteAdapter, "name" | "flagLabels">,
): SiteText {
  return {
    name: adapter.name,
    flagLabel: (flag) => adapter.flagLabels?.[flag] ?? capitalize(flag),
  };
}

/** The site's own marks, named as the site's so "Saved" is never read as a tracker status. */
const siteMarks = (flags: JobFlag[], site: SiteText): string =>
  `${flags.map(site.flagLabel).join(" · ")} on ${site.name}`;

function exactReason(row: PageRow, flags: JobFlag[], site: SiteText): string {
  const label = currentLabel(row.status);
  let reason = label ? `In tracker: ${label}` : "In tracker";
  if (row.addedOn) reason += ` · added ${formatDate(row.addedOn)}`;
  if (flags.length) reason += ` · ${siteMarks(flags, site)}`;
  return reason;
}

function toneOf(label: string | null | undefined, tones: Tones): Tone | null {
  return label ? (tones[toneKey(label)] ?? null) : null;
}

function exactBadge(
  row: PageRow,
  flags: JobFlag[],
  tones: Tones,
  site: SiteText,
): Badge {
  const label = currentLabel(row.status);
  const parts: string[] = [];
  if (row.addedOn) parts.push(`added ${formatDate(row.addedOn)}`);
  if (flags.length) parts.push(siteMarks(flags, site));
  return {
    status: label || "In tracker",
    details: parts.join(" · "),
    tone: toneOf(label, tones),
    kind: "tracked",
  };
}

function companyBadge(rows: PageRow[], tones: Tones): Badge {
  const row = mostRecent(rows);
  const label = currentLabel(row.status);
  const parts = [row.title];
  if (label) parts.push(label);
  if (rows.length > 1) parts.push(`+${rows.length - 1} more`);
  return {
    status: "Same company",
    details: parts.join(" · "),
    tone: toneOf(label, tones),
    kind: "company",
  };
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
  tones: Tones,
  site: SiteText,
): Classification {
  const companyRows = index.get(normalize(card.company)) ?? [];
  const key = rowKey(card.company, card.title);
  const exact = companyRows.filter((r) => rowKey(r.company, r.title) === key);
  // add-page HLD §4: a row with an empty Title blocks the whole company; an exact row wins.
  const companyOnly = companyRows.filter((r) => normalize(r.title) === "");

  const tracked = exact.length ? exact : companyOnly;
  if (tracked.length) {
    const row = mostRecent(tracked);
    return {
      level: "strong",
      reason: exactReason(row, card.flags, site),
      badge: exactBadge(row, card.flags, tones, site),
    };
  }
  if (card.flags.length) {
    const status = siteMarks(card.flags, site);
    return {
      level: "strong",
      reason: status,
      badge: { status, details: "", tone: null, kind: "site" },
    };
  }
  if (companyRows.length)
    return {
      level: "light",
      reason: companyReason(companyRows),
      badge: companyBadge(companyRows, tones),
    };
  return { level: "none", reason: null, badge: null };
}
