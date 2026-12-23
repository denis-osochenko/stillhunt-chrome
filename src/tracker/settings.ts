import { fold } from "./keys";
import { findLabel } from "./labels";
import type { CategoryDef, TrackerSchema } from "./types";

export type SettingKey =
  | "defaultStatus"
  | "freshHours"
  | "boardColumns"
  | "staleDays"
  | "linkedinPages";

/** Canonical Settings-tab row names for the stored settings (add-page HLD §6, board HLD §9.1). */
export const SETTING_KEYS: Record<SettingKey, string> = {
  defaultStatus: "Default status",
  freshHours: "Fresh posts window (hours)",
  boardColumns: "Board columns",
  staleDays: "Stale after (days)",
  linkedinPages: "LinkedIn page changes",
};

/**
 * The Settings-tab row that holds an Excel file's tracker id (excel PRD §7.3).
 * Not a user setting: it is not in SETTING_KEYS, so setSetting cannot write it
 * and the Google path never reads or writes it.
 */
export const TRACKER_ID_ROW = "Tracker id";

export const DEFAULT_STALE_DAYS = 14;

/** Rows written to a new tracker so the defaults are visible and editable (board HLD §9.1). */
export const SEED_SETTINGS: Record<
  Exclude<SettingKey, "linkedinPages">,
  string
> = {
  defaultStatus: "Saved",
  freshHours: "12",
  boardColumns: "Saved, Applied, In progress, Offer, Closed",
  staleDays: String(DEFAULT_STALE_DAYS),
};

export const DEFAULT_FRESH_HOURS = 12;

const MIN_FRESH_HOURS = 1;
const MAX_FRESH_HOURS = 168; // 7 days

/** board HLD §9.1: the stale threshold default and the settings view's choices. */
export const STALE_CHOICES = [7, 14, 21, 30, 60] as const;

const MIN_STALE_DAYS = 1;
const MAX_STALE_DAYS = 365;

/** True for whole numbers 1..365 written as plain digits (board HLD §9.1). */
export function isValidStaleDays(v: string): boolean {
  if (!/^\d+$/.test(v)) return false;
  const n = Number(v);
  return n >= MIN_STALE_DAYS && n <= MAX_STALE_DAYS;
}

/**
 * The stale threshold in days; absent or empty means the default, invalid
 * text falls back with a warning (board HLD §9.1).
 */
export function resolveStaleDays(
  schema: Pick<TrackerSchema, "settings"> | null,
): { days: number; invalid?: string } {
  const raw = schema?.settings?.staleDays;
  if (raw === undefined || raw === "") return { days: DEFAULT_STALE_DAYS };
  return isValidStaleDays(raw)
    ? { days: Number(raw) }
    : { days: DEFAULT_STALE_DAYS, invalid: raw };
}

/**
 * Splits a comma-separated list (board HLD §9.1). A part in double quotes is
 * taken whole (`""` inside is a literal quote); other parts are trimmed;
 * empty parts are dropped; an unclosed quote takes the rest of the text.
 */
export function parseList(raw: string): string[] {
  const out: string[] = [];
  let i = 0;
  while (i <= raw.length) {
    while (raw[i] === " " || raw[i] === "\t") i++;
    let part: string;
    if (raw[i] === '"') {
      i++;
      let text = "";
      while (i < raw.length) {
        if (raw[i] === '"') {
          if (raw[i + 1] === '"') {
            text += '"';
            i += 2;
            continue;
          }
          i++;
          break;
        }
        text += raw[i++];
      }
      while (i < raw.length && raw[i] !== ",") i++; // text after the closing quote is ignored
      part = text;
    } else {
      const end = raw.indexOf(",", i);
      const stop = end === -1 ? raw.length : end;
      part = raw.slice(i, stop).trim();
      i = stop;
    }
    if (part !== "") out.push(part);
    i++; // the comma
  }
  return out;
}

/** The inverse of `parseList`: joined by ", ", quoting a name with `,`, `"` or edge spaces (board HLD §9.1). */
export function formatList(names: readonly string[]): string {
  return names
    .map((n) =>
      /[,"]/.test(n) || n !== n.trim() ? `"${n.replace(/"/g, '""')}"` : n,
    )
    .join(", ");
}

/**
 * The board's column order as category names (PRD §9.1, board HLD §9.1): a
 * missing row counts as the seed list; "" or nothing matched gives the
 * Categories order; otherwise the listed categories come first and the
 * unlisted ones are inserted before the last listed one, in Categories order.
 */
export function resolveBoardColumns(
  schema: Pick<TrackerSchema, "categories" | "settings">,
): string[] {
  const raw = schema.settings?.boardColumns ?? SEED_SETTINGS.boardColumns;
  const categories = schema.categories;
  if (raw.trim() === "") return categories.map((c) => c.name);
  const listed: CategoryDef[] = [];
  const seen = new Set<string>();
  for (const name of parseList(raw)) {
    const match = categories.find((c) => fold(c.name) === fold(name));
    if (match === undefined || seen.has(fold(match.name))) continue;
    seen.add(fold(match.name));
    listed.push(match);
  }
  if (listed.length === 0) return categories.map((c) => c.name);
  const last = listed[listed.length - 1] as CategoryDef;
  const unlisted = categories.filter((c) => !seen.has(fold(c.name)));
  return [...listed.filter((c) => c !== last), ...unlisted, last].map(
    (c) => c.name,
  );
}

/** True for whole numbers 1..168 written as plain digits (add-page HLD §6). */
export function isValidFreshHours(v: string): boolean {
  if (!/^\d+$/.test(v)) return false;
  const n = Number(v);
  return n >= MIN_FRESH_HOURS && n <= MAX_FRESH_HOURS;
}

/**
 * Resolves the status a new row starts with. Without a stored default the
 * fallback is a "Saved" label when the sheet has one; an unknown stored
 * default is reported as `invalid` so the caller can warn (add-page HLD §6).
 */
export function resolveDefaultStatus(
  schema: Pick<TrackerSchema, "labels" | "settings"> | null,
): { label: string | null; invalid?: string } {
  if (schema === null) return { label: null };
  const raw = schema.settings?.defaultStatus;
  if (raw === undefined) {
    const saved = findLabel("Saved", schema.labels);
    return { label: saved?.label ?? null };
  }
  if (raw === "") return { label: null };
  const match = findLabel(raw, schema.labels);
  return match === undefined
    ? { label: null, invalid: raw }
    : { label: match.label };
}

/** Stored fresh-window hours; absent or empty means the default, invalid text falls back with a warning (add-page HLD §6). */
export function resolveFreshHours(
  schema: Pick<TrackerSchema, "settings"> | null,
): { hours: number; invalid?: string } {
  const raw = schema?.settings?.freshHours;
  if (raw === undefined || raw === "") return { hours: DEFAULT_FRESH_HOURS };
  return isValidFreshHours(raw)
    ? { hours: Number(raw) }
    : { hours: DEFAULT_FRESH_HOURS, invalid: raw };
}

/** True for "on" or "off" in any case, with surrounding spaces ignored. */
export function isValidSiteSetting(v: string): boolean {
  const t = v.trim().toLowerCase();
  return t === "on" || t === "off";
}

/**
 * The On/Off site setting: absent or empty means unset; any other text
 * falls back to "Off" and is reported as `invalid` so the caller can warn.
 */
export function resolveSiteSetting(
  schema: Pick<TrackerSchema, "settings"> | null,
  key: "linkedinPages",
): { value: "On" | "Off" | null; invalid?: string } {
  const raw = schema?.settings?.[key];
  if (raw === undefined || raw === "") return { value: null };
  const t = raw.trim().toLowerCase();
  if (t === "on") return { value: "On" };
  if (t === "off") return { value: "Off" };
  return { value: "Off", invalid: raw };
}
