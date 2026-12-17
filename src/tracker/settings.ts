import { findLabel } from "./labels";
import type { TrackerSchema } from "./types";

export type SettingKey = "defaultStatus" | "freshHours";

/** Canonical Settings-tab row names for the stored settings (add-page HLD §6). */
export const SETTING_KEYS: Record<SettingKey, string> = {
  defaultStatus: "Default status",
  freshHours: "Fresh posts window (hours)",
};

/** Rows written to a new tracker so the defaults are visible and editable. */
export const SEED_SETTINGS: Record<SettingKey, string> = {
  defaultStatus: "Saved",
  freshHours: "12",
};

export const DEFAULT_FRESH_HOURS = 12;

const MIN_FRESH_HOURS = 1;
const MAX_FRESH_HOURS = 168; // 7 days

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
