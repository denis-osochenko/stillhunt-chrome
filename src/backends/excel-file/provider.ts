import { CATEGORIES_TITLE } from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import type { Cell } from "@/tracker/parse";
import { SETTINGS_TITLE, STATUSES_TITLE } from "@/tracker/tabs";
import { TrackerError } from "@/errors";
import type { BackendProvider, TrackerPreview } from "@/backends/types";
import { ExcelBackend, openForEdit } from "./backend";
import type { Workbook } from "./book/workbook";
import { newWorkbook } from "./template";
import { fileError } from "./errors";
import { TrackerFile, type FileStore } from "./file";
import { step } from "./edits";

const text = (c: Cell | undefined): string => String(c ?? "").trim();

/** What opening the file as a tracker would add (excel HLD §5); reads only. */
function previewOf(book: Workbook): TrackerPreview {
  const table = book.main().table();
  const { columns, missing } = mapHeader(table[0] ?? []);
  const dataRows = table
    .slice(1)
    .filter((row) => row.some((c) => text(c) !== "")).length;
  const missingTabs = [STATUSES_TITLE, CATEGORIES_TITLE, SETTINGS_TITLE]
    .filter((title) => book.tab(title) === undefined)
    .map((title) => title as "Statuses" | "Categories" | "Settings");
  return {
    tab: book.main().title,
    isTracker: columns.Company !== undefined && columns.Title !== undefined,
    missingColumns: missing,
    missingTabs,
    dataRows,
    canEdit: true,
  };
}

/** The Excel backend: one local file per tracker, found through the file store. */
export function excelFileProvider(files: FileStore): BackendProvider {
  return {
    type: "excel-file",
    build(config, opts) {
      if (!config.id)
        throw new TrackerError("NotConfigured", "Could not open the tracker.");
      return new ExcelBackend(
        new TrackerFile(files, config.id),
        opts?.readOnly === true ? { formatOnLoad: false } : undefined,
      );
    },
    async create(opts) {
      if (opts.fileId === undefined) throw fileError("FileNotHere");
      const file = new TrackerFile(files, opts.fileId);
      await file.read();
      const bytes = await newWorkbook(opts.statusMode);
      if (!(await file.write(bytes))) throw fileError("FileLocked");
      return { type: "excel-file", id: opts.fileId, name: await file.name() };
    },
    async inspect(id) {
      const file = new TrackerFile(files, id);
      // The same checks as a write: a file that a later load would refuse is refused here too.
      const book = await step(async () => openForEdit(await file.read()));
      return previewOf(book);
    },
    retain: (id) => files.retain(id),
  };
}
