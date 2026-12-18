import { fold } from "../../../tracker/keys";
import { labelCategory } from "../../../tracker/tone";
import type {
  LabelDef,
  TrackerRow,
  TrackerSchema,
} from "../../../tracker/types";

/**
 * The labels most jobs hold as their current status, for the card menu's "Move to" list
 * (board HLD §6). The current label is the last entry of `status`; rows with an empty
 * status are skipped. Labels no job holds and the `exclude` label (the card's own, matched
 * with `fold`) are dropped; ties follow `labels` order; at most `n` entries, each with the
 * spelling from `labels`.
 */
export function mostUsed(
  rows: TrackerRow[],
  labels: LabelDef[],
  exclude: string,
  n = 5,
): { label: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const row of rows) {
    const current = row.status[row.status.length - 1];
    if (current === undefined || current.trim() === "") continue;
    const key = fold(current);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const excluded = fold(exclude);
  const entries: { label: string; count: number; index: number }[] = [];
  labels.forEach((def, index) => {
    const key = fold(def.label);
    if (key === excluded) return;
    const count = counts.get(key) ?? 0;
    if (count === 0) return;
    entries.push({ label: def.label, count, index });
  });
  entries.sort((a, b) => b.count - a.count || a.index - b.index);
  return entries.slice(0, n).map(({ label, count }) => ({ label, count }));
}

/**
 * Every label grouped under its category, for the card menu's "All statuses" submenu
 * (board HLD §6). One group per category of `order` (board order), its labels in
 * `schema.labels` order under the category's `schema.categories` spelling, all matched with
 * `fold`. A label whose category is empty or unknown joins the "In progress" group when the
 * schema has that category (`labelCategory`'s fallback); the "No category" group holds only
 * the labels `labelCategory` leaves undefined, i.e. a sheet without an "In progress"
 * category. Empty groups are dropped.
 */
export function allStatuses(
  schema: TrackerSchema,
  order: string[],
): { category: string; labels: string[] }[] {
  const groups: { name: string; labels: string[] }[] = [];
  for (const name of order) {
    const category = schema.categories.find((c) => fold(c.name) === fold(name));
    if (category) groups.push({ name: category.name, labels: [] });
  }
  const noCategory: string[] = [];
  for (const def of schema.labels) {
    const cat = labelCategory(schema.labels, schema.categories, def.label);
    if (!cat) {
      noCategory.push(def.label);
      continue;
    }
    groups.find((g) => fold(g.name) === fold(cat.name))?.labels.push(def.label);
  }
  const result = groups
    .filter((g) => g.labels.length > 0)
    .map((g) => ({ category: g.name, labels: g.labels }));
  if (noCategory.length > 0)
    result.push({ category: "No category", labels: noCategory });
  return result;
}
