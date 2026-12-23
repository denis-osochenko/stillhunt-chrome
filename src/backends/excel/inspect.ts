import { mapHeader } from "@/tracker/columns";
import { isBlankTable } from "@/backends/ops/settings-ops";
import type { TrackerDocument } from "@/backends/ops/table-ops";
import type { TrackerPreview } from "../types";
import { readTrackerId } from "./tracker-id";

const SIDE_TABS = [
  ["Statuses", "statuses"],
  ["Categories", "categories"],
  ["Settings", "settings"],
] as const;

/**
 * What opening the file as a tracker would add (excel PRD §4.4). Reads only:
 * the rows, the columns and the tabs as stored. `tab` is the name of the tab
 * the tracker is read from.
 */
export function previewDocument(
  doc: TrackerDocument,
  tab: string,
  canEdit: boolean,
): TrackerPreview {
  const { columns, missing } = mapHeader(doc.tables.main[0] ?? []);
  const trackerId = readTrackerId(doc.tables.settings);
  return {
    ...(trackerId === undefined ? {} : { trackerId }),
    tab,
    isTracker: columns.Company !== undefined && columns.Title !== undefined,
    missingColumns: missing,
    missingTabs: SIDE_TABS.filter(([, key]) =>
      isBlankTable(doc.tables[key]),
    ).map(([name]) => name),
    dataRows: doc.tables.main
      .slice(1)
      .filter((row) => row.some((c) => String(c ?? "").trim() !== "")).length,
    canEdit,
  };
}
