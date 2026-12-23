import type { StatusMode } from "@/tracker/types";
import * as ops from "@/backends/ops/table-ops";
import type { TrackerDocument } from "@/backends/ops/table-ops";

/**
 * A new tracker's document: the four tabs with the seed, the standard
 * columns, the chosen status mode and our colour rules (excel PRD §9).
 * Built with the same table ops the backends use, so a new file and a
 * tidied one agree.
 */
export function seedDocument(statusMode: StatusMode): TrackerDocument {
  let doc = ops.ensureSchema({
    tables: { main: [], statuses: [], settings: [], categories: [] },
    rules: [],
  });
  if (statusMode === "history") doc = ops.setStatusMode(doc, "history");
  return ops.ensureFormatting(doc);
}
