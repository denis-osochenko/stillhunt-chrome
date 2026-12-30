import { mapHeader } from "@/tracker/columns";
import type { TrackerPreview } from "../types";
import type { FileStore } from "./file-store";
import { refusal } from "./file-store";
import { TrackerFile, type SideTab } from "./tracker-file";

const SIDE_TABS = [
  ["Statuses", "statuses"],
  ["Categories", "categories"],
  ["Settings", "settings"],
] as const satisfies readonly (readonly [string, SideTab])[];

/** Describes what opening the file as a tracker would add, or refuses it. Reads only. */
export async function inspectFile(store: FileStore): Promise<TrackerPreview> {
  const { bytes } = await store.read("read");
  let file: TrackerFile;
  try {
    file = await TrackerFile.open(bytes);
  } catch (e) {
    throw refusal(store.name, e);
  }
  const { main } = file.document().tables;
  const { columns, missing } = mapHeader(main[0] ?? []);
  return {
    tab: file.main.name,
    isTracker: columns.Company !== undefined && columns.Title !== undefined,
    missingColumns: missing,
    missingTabs: SIDE_TABS.filter(
      ([, tab]) => file.side(tab) === undefined,
    ).map(([name]) => name),
    dataRows: main
      .slice(1)
      .filter((row) => row.some((c) => String(c ?? "").trim() !== "")).length,
    canEdit: true,
  };
}
