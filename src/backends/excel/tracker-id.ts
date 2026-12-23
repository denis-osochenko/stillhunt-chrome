import { TrackerError } from "@/errors";
import { fold } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import { TRACKER_ID_ROW } from "@/tracker/settings";
import { upsertSetting } from "../ops/settings-ops";
import type { TrackerDocument } from "../ops/table-ops";

/**
 * The tracker id a file's Settings tab holds, or undefined when it holds none
 * (excel PRD §7.3). The id is the same on every computer that opens the file.
 */
export function readTrackerId(settings: Cell[][]): string | undefined {
  const row = settings.find(
    (r) => fold(String(r[0] ?? "")) === fold(TRACKER_ID_ROW),
  );
  const id = String(row?.[1] ?? "").trim();
  return id === "" ? undefined : id;
}

/**
 * The document with its tracker id set to `id`. A file without one gets the row,
 * the only row added to the Settings tab; a file that already holds `id` is
 * returned as it is; a file that holds another id is refused, so a second
 * computer can never take over the identity of another file.
 */
export function adoptTrackerId(
  doc: TrackerDocument,
  id: string,
): TrackerDocument {
  const current = readTrackerId(doc.tables.settings);
  if (current === id) return doc;
  if (current !== undefined)
    throw new TrackerError(
      "SchemaInvalid",
      "The file changed while it was being opened. Open it again.",
    );
  return {
    ...doc,
    tables: {
      ...doc.tables,
      settings: upsertSetting(doc.tables.settings, TRACKER_ID_ROW, id),
    },
  };
}
