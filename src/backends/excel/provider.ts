import { mapHeader } from "@/tracker/columns";
import { TrackerError } from "@/errors";
import { isBlankTable } from "../ops/table-ops";
import type { BackendProvider, TrackerPreview } from "../types";
import { ExcelBackend } from "./backend";
import { TrackerFile, type Handles } from "./file";
import { newWorkbook } from "./new-workbook";
import { Workbook } from "./workbook";

/** What opening the file as a tracker would add. Reads only. */
function preview(w: Workbook): TrackerPreview {
  const { main } = w.doc.tables;
  const { columns, missing } = mapHeader(main[0] ?? []);
  return {
    tab: w.mainTitle,
    isTracker: columns.Company !== undefined && columns.Title !== undefined,
    missingColumns: missing,
    missingTabs: (
      [
        ["statuses", "Statuses"],
        ["categories", "Categories"],
        ["settings", "Settings"],
      ] as const
    )
      .filter(([tab]) => !w.hasSideTab(tab))
      .map(([, title]) => title),
    dataRows: main.slice(1).filter((row) => !isBlankTable([row])).length,
    canEdit: true, // Chrome is asked when the file is opened
  };
}

/** The Excel backend: files the pages picked and `handles` keeps (Excel storage HLD §1). */
export function excelProvider(handles: Handles): BackendProvider {
  const file = (id: string): TrackerFile => new TrackerFile(handles, id);
  return {
    type: "excel",
    direct: true,
    build(config, opts) {
      return new ExcelBackend(file(config.id), {
        readOnly: opts?.readOnly === true,
      });
    },
    async create({ id, statusMode }) {
      if (id === undefined)
        throw new TrackerError("NotConfigured", "No file was chosen.");
      const target = file(id);
      await target.checkAccess();
      await target.replace(await newWorkbook(statusMode), null);
      return { type: "excel", id, name: await target.name() };
    },
    async inspect(id) {
      return preview(await Workbook.open((await file(id).read()).bytes));
    },
    promote: (from, to) => handles.move(from, to),
    keepOnly: (id) => handles.keepOnly(id),
  };
}
