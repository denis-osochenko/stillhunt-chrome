/** Settings-tab operations (add-page HLD §6), shared by table-ops. Pure; no imports from table-ops. */
import { fold } from "@/tracker/keys";
import { findLabel } from "@/tracker/labels";
import type { Cell } from "@/tracker/parse";
import {
  formatList,
  isValidFreshHours,
  isValidSiteSetting,
  isValidStaleDays,
  parseList,
  SEED_SETTINGS,
  type SettingKey,
} from "@/tracker/settings";
import { settingsTable } from "@/tracker/tabs";
import type { TrackerSchema } from "@/tracker/types";
import { TrackerError } from "@/errors";

export const isBlankTable = (t: Cell[][]): boolean =>
  t.every((r) => r.every((c) => String(c ?? "").trim() === ""));

/** A new tracker's Settings tab. */
export const seededSettings = (): Cell[][] =>
  settingsTable({ statusMode: "single", ...SEED_SETTINGS });

/** Replaces or appends one Settings row; a blank tab is seeded first. */
export function upsertSetting(
  settings: Cell[][],
  key: string,
  value: string,
): Cell[][] {
  if (isBlankTable(settings)) {
    return upsertSetting(seededSettings(), key, value);
  }
  const out = settings.map((r) => [...r]);
  const row = out.find((r) => fold(r[0]) === fold(key));
  if (row) {
    while (row.length < 2) row.push("");
    row[1] = value;
  } else {
    out.push([key, value]);
  }
  return out;
}

/**
 * The trimmed value to store, or SchemaInvalid. A default status takes its
 * label's canonical spelling and board columns take their categories'
 * canonical spelling (quoted list, board HLD §9.1); both allow "" (board HLD §9.1).
 */
export function normalizeSetting(
  key: SettingKey,
  value: string,
  schema: Pick<TrackerSchema, "labels" | "categories">,
): string {
  const v = value.trim();
  if (key === "defaultStatus") {
    if (v === "") return v;
    const match = findLabel(v, schema.labels);
    if (match === undefined)
      throw new TrackerError("SchemaInvalid", `"${v}" is not a known status.`);
    return match.label;
  }
  if (key === "boardColumns") {
    if (v === "") return v;
    const out: string[] = [];
    for (const name of parseList(v)) {
      const match = schema.categories.find((c) => fold(c.name) === fold(name));
      if (match === undefined)
        throw new TrackerError("SchemaInvalid", `"${name}" is not a category.`);
      if (!out.includes(match.name)) out.push(match.name);
    }
    return formatList(out);
  }
  if (key === "staleDays") {
    if (!isValidStaleDays(v))
      throw new TrackerError(
        "SchemaInvalid",
        "The stale threshold must be a whole number of days from 1 to 365.",
      );
    return v;
  }
  if (key === "linkedinPages") {
    if (!isValidSiteSetting(v))
      throw new TrackerError("SchemaInvalid", "Use On or Off.");
    return v.trim().toLowerCase() === "on" ? "On" : "Off";
  }
  if (!isValidFreshHours(v))
    throw new TrackerError(
      "SchemaInvalid",
      "The fresh posts window must be a whole number of hours from 1 to 168.",
    );
  return v;
}
