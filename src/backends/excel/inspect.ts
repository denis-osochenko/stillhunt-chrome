import { CATEGORIES_TITLE } from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import { SETTINGS_TITLE, STATUSES_TITLE } from "@/tracker/tabs";
import type { TrackerPreview } from "../types";
import {
  contentError,
  openWorkbook,
  readTracker,
  type SideTab,
} from "./document";
import type { TrackerFile } from "./file";
import { Unusable } from "./problems";

const SIDE_TABS = [
  ["statuses", STATUSES_TITLE],
  ["categories", CATEGORIES_TITLE],
  ["settings", SETTINGS_TITLE],
] as const satisfies [SideTab, string][];

/** What using a picked file as the tracker would add; it is only read (Excel PRD §4.4). */
export async function inspectFile(file: TrackerFile): Promise<TrackerPreview> {
  const { bytes } = await file.read("read");
  try {
    const { main, side } = readTracker(await openWorkbook(bytes));
    const table = main.table();
    const { columns, missing } = mapHeader(table[0] ?? []);
    return {
      tab: main.name,
      isTracker: columns.Company !== undefined && columns.Title !== undefined,
      missingColumns: missing,
      missingTabs: SIDE_TABS.filter(([key]) => side[key] === undefined).map(
        ([, title]) => title,
      ),
      dataRows: main.filledRows().filter((r) => r > 1).length,
      canEdit: true,
    };
  } catch (e) {
    const cause = contentError(e);
    if (cause instanceof Unusable) throw cause.refusal(await file.name());
    throw cause;
  }
}
