import { fold } from "../../../tracker/keys";
import { resolveBoardColumns } from "../../../tracker/settings";
import type {
  CategoryDef,
  TrackerRow,
  TrackerSchema,
} from "../../../tracker/types";

const IN_PROGRESS = "In progress";

/**
 * The board's columns as category definitions, in the `Board columns` order
 * (board HLD §6, PRD §9.1): `resolveBoardColumns` answers the names, and each
 * becomes the schema's CategoryDef.
 */
export function boardOrder(schema: TrackerSchema): CategoryDef[] {
  const order: CategoryDef[] = [];
  for (const name of resolveBoardColumns(schema)) {
    const def = schema.categories.find((c) => fold(c.name) === fold(name));
    if (def !== undefined) order.push(def);
  }
  return order;
}

/**
 * The column a row sits in, as a category name of `order`, or "" for the No
 * status column (board HLD §6, PRD §5.3). The current label is the last entry
 * of `status`: its category when valid and listed in `order`; otherwise the
 * "In progress" fallback when `order` has such a category (initial §5.4);
 * otherwise "". An empty status is always the No status column.
 */
export function columnOf(
  row: TrackerRow,
  schema: TrackerSchema,
  order: CategoryDef[],
): string {
  const current = row.status[row.status.length - 1];
  if (current === undefined || current.trim() === "") return "";
  const def = schema.labels.find((l) => fold(l.label) === fold(current));
  const category =
    def !== undefined && def.category !== ""
      ? schema.categories.find((c) => fold(c.name) === fold(def.category))
      : undefined;
  if (category !== undefined) {
    const column = order.find((c) => fold(c.name) === fold(category.name));
    if (column !== undefined) return column.name;
  }
  const fallback = order.find((c) => fold(c.name) === fold(IN_PROGRESS));
  return fallback === undefined ? "" : fallback.name;
}
