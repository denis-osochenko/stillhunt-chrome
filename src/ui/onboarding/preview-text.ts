/** The words that say what opening a file as a tracker would add (the preview of initial §4.1 and excel PRD §4.4). */
import type { TrackerPreview } from "@/backends/types";

/** "the columns A, B; and the tabs C", or "" when nothing is missing. */
export function previewAdditions(p: TrackerPreview): string {
  return [
    p.missingColumns.length ? `the columns ${p.missingColumns.join(", ")}` : "",
    p.missingTabs.length ? `the tabs ${p.missingTabs.join(", ")}` : "",
  ]
    .filter((x) => x !== "")
    .join("; and ");
}

/** "1 row" or "N rows". */
export const previewRows = (p: TrackerPreview): string =>
  p.dataRows === 1 ? "1 row" : `${p.dataRows} rows`;
