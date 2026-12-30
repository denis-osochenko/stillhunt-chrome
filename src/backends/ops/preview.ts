import { mapHeader } from "@/tracker/columns";
import type { Cell } from "@/tracker/parse";
import type { TrackerPreview } from "../types";
import type { SideTab } from "./tabs";

/** What `tracker.inspect` says about a file, from its main tab's title and cells and the side tabs it has. */
export function previewOf(
  tab: string,
  main: Cell[][],
  sides: Partial<Record<SideTab, unknown>>,
): Omit<TrackerPreview, "canEdit"> {
  const { columns, missing } = mapHeader(main[0] ?? []);
  const missingTabs: TrackerPreview["missingTabs"] = [];
  if (sides.statuses === undefined) missingTabs.push("Statuses");
  if (sides.categories === undefined) missingTabs.push("Categories");
  if (sides.settings === undefined) missingTabs.push("Settings");
  return {
    tab,
    isTracker: columns.Company !== undefined && columns.Title !== undefined,
    missingColumns: missing,
    missingTabs,
    dataRows: main
      .slice(1)
      .filter((row) => row.some((c) => String(c ?? "").trim() !== "")).length,
  };
}
