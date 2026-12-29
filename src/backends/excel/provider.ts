import { fileProblem, TrackerError } from "@/errors";
import { mapHeader } from "@/tracker/columns";
import type { LocalDate } from "@/tracker/types";
import type { BackendProvider, TrackerPreview } from "../types";
import { ExcelBackend } from "./backend";
import { SIDE_TITLES, type SideTab } from "./document";
import { TrackerFile, type FileHandle } from "./file";
import { newTrackerWorkbook } from "./new-tracker";
import { openTracker, tidy, viewOf } from "./tidy";

export interface ExcelProviderDeps {
  /** The handle stored for a connection; null when this browser never opened the file. */
  handle(id: string): Promise<FileHandle | null>;
  today?: () => LocalDate;
}

/** What opening the file as a tracker would add; reads only. */
async function previewOf(bytes: Uint8Array): Promise<TrackerPreview> {
  const { tabs, doc } = await openTracker(bytes);
  const [header = [], ...rows] = doc.tables.main;
  const { columns, missing } = mapHeader(header);
  return {
    tab: tabs.main.title,
    isTracker: columns.Company !== undefined && columns.Title !== undefined,
    missingColumns: missing,
    missingTabs: (["statuses", "categories", "settings"] as SideTab[])
      .filter((tab) => tabs[tab] === undefined)
      .map((tab) => SIDE_TITLES[tab] as TrackerPreview["missingTabs"][number]),
    dataRows: rows.filter((row) =>
      row.some((c) => String(c ?? "").trim() !== ""),
    ).length,
    canEdit: true,
  };
}

/** The tracker in an .xlsx file on the user's computer (excel HLD §2). */
export function excelProvider(deps: ExcelProviderDeps): BackendProvider {
  // One line for every file: a load that tidies and a write never overlap.
  let tail: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(run: () => Promise<T>): Promise<T> => {
    const mine = tail.then(run);
    tail = mine.catch(() => undefined);
    return mine;
  };
  const fileOf = (id: string) => new TrackerFile(() => deps.handle(id));
  return {
    type: "excel",
    direct: true,
    build(config, opts) {
      if (!config.id)
        throw new TrackerError("NotConfigured", "Could not open the tracker.");
      return new ExcelBackend(fileOf(config.id), {
        inOrder,
        readOnly: opts?.readOnly === true,
        ...(deps.today ? { today: deps.today } : {}),
      });
    },
    create({ statusMode, id }) {
      return inOrder(async () => {
        const handle = id === undefined ? null : await deps.handle(id);
        if (id === undefined || handle === null)
          throw new TrackerError("FileElsewhere", "No file was picked.");
        const config = { type: "excel" as const, id, name: handle.name };
        const file = fileOf(id);
        // The save dialog leaves an empty file. One that holds something was made by the try before,
        // whose answer was lost, and may have jobs by now: it is connected as it is.
        const { bytes: held } = await file.read();
        if (held.length > 0) {
          const made = await previewOf(held);
          if (!made.isTracker) throw fileProblem("busy");
          return config;
        }
        const t = viewOf(newTrackerWorkbook(statusMode));
        tidy(t);
        const bytes = new Uint8Array(await t.wb.save());
        await openTracker(bytes);
        if ((await file.replace(held, bytes)) === null)
          throw fileProblem("busy");
        return config;
      });
    },
    inspect: (id) =>
      inOrder(async () => previewOf((await fileOf(id).read("read")).bytes)),
  };
}
