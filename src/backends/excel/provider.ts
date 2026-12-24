/** Excel behind the provider interface: create, preview and which handle a tracker keeps. */
import { mapHeader } from "@/tracker/columns";
import type { LocalDate, StatusMode } from "@/tracker/types";
import { TrackerError } from "@/errors";
import { PRODUCT_NAME } from "@/config";
import { blankPackage } from "@/xlsx/blank";
import { openWorkbook } from "@/xlsx/workbook";
import * as ops from "../ops/table-ops";
import type { BackendConfig, BackendProvider, TrackerPreview } from "../types";
import { openDocument, Refused, XlsxBackend } from "./backend";
import { FileSource, probeHandle, type HandleStore } from "./file";
import { addFilter, setWidths, styleHeader } from "./formatting";
import { MAIN_TITLE, readDocument, SIDE_TABS, SIDE_TITLES } from "./tables";
import { format, writeSchema, writeSideTab } from "./writes";

export type { HandleStore };

const WIDTHS = {
  main: [24, 32, 40, 22, 12, 12, 14, 40],
  statuses: [26, 16],
  categories: [16, 10, 56],
  settings: [28, 44],
};

/** A new tracker file: the same passes as a tidy, so there is one look. */
export async function newTracker(statusMode: StatusMode): Promise<Uint8Array> {
  const opened = readDocument(
    await openWorkbook(
      await blankPackage([MAIN_TITLE, ...Object.values(SIDE_TITLES)]),
    ),
  );
  // The blank tabs are there, so the passes add none and style none.
  writeSchema(opened, ops.ensureSchema(opened.doc));
  writeSideTab(
    opened,
    "settings",
    ops.setStatusMode(opened.doc, statusMode).tables.settings,
  );
  format(opened);
  const { wb } = opened;
  const width = (opened.doc.tables.main[0] ?? []).length;
  styleHeader(wb, wb.worksheet(opened.main), width);
  setWidths(wb.worksheet(opened.main), WIDTHS.main);
  for (const tab of SIDE_TABS) {
    const sheet = wb.worksheet(opened.tabs[tab] as typeof opened.main);
    styleHeader(wb, sheet, opened.doc.tables[tab][0]?.length ?? 0);
    setWidths(sheet, WIDTHS[tab]);
  }
  addFilter(wb, opened.main, width, 1);
  return wb.save();
}

/** The set-up wording for a file that cannot be opened (excel LLD §11). */
function refusal(e: Refused): TrackerError {
  const { file: name, why } = e;
  if (why === "encrypted")
    return new TrackerError(
      "FileProblem",
      `“${name}” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    );
  if (typeof why === "string")
    return new TrackerError(
      "FileProblem",
      `“${name}” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    );
  return new TrackerError(
    "FileProblem",
    `“${name}” contains ${why.holds}, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
  );
}

export function excelProvider(deps: {
  handles: HandleStore;
  today?: () => LocalDate;
}): BackendProvider {
  const { handles } = deps;
  const notConfigured = (): TrackerError =>
    new TrackerError("NotConfigured", "Could not open the tracker.");
  const source = (id: string, name: string): FileSource =>
    new FileSource(handles, id, name);
  /** The name is the handle's own, whatever the caller remembers. */
  const nameOf = async (id: string): Promise<string> =>
    (await handles.get(id))?.name ?? "";

  return {
    type: "excel",
    immediate: true,

    build(config) {
      if (!config.id) throw notConfigured();
      return new XlsxBackend(
        source(config.id, config.name ?? ""),
        deps.today ? { today: deps.today } : {},
      );
    },

    async create({ statusMode, fileId }) {
      if (!fileId) throw notConfigured();
      const name = await nameOf(fileId);
      const file = source(fileId, name);
      const handle = await file.open();
      await file.replace(handle, await newTracker(statusMode));
      return { type: "excel", id: fileId, name };
    },

    async inspect(id): Promise<TrackerPreview> {
      const file = source(id, await nameOf(id));
      const { bytes } = await file.read();
      let opened;
      try {
        opened = await openDocument(bytes, file.name);
      } catch (e) {
        if (e instanceof Refused) throw refusal(e);
        throw e;
      }
      const table = opened.doc.tables.main;
      const { columns, missing } = mapHeader(table[0] ?? []);
      return {
        tab: opened.main.name,
        isTracker: columns.Company !== undefined && columns.Title !== undefined,
        missingColumns: missing,
        missingTabs: SIDE_TABS.filter((tab) => !opened.tabs[tab]).map(
          (tab) => SIDE_TITLES[tab] as TrackerPreview["missingTabs"][number],
        ),
        dataRows: table
          .slice(1)
          .filter((row) => row.some((c) => String(c ?? "").trim() !== ""))
          .length,
        canEdit: true,
      };
    },

    /**
     * The same file name whose old handle is absent or gone is the same
     * tracker, opened on a second computer or found again: it keeps its id.
     */
    async adopt(next, current: BackendConfig | null) {
      if (
        current?.type !== "excel" ||
        current.name !== next.name ||
        current.id === next.id
      )
        return next;
      const old = await handles.get(current.id);
      if (old !== null && (await probeHandle(old)) !== "missing") return next;
      const made = await handles.get(next.id);
      if (made === null) return next;
      await handles.put(current.id, made);
      await handles.remove(next.id);
      return { ...next, id: current.id };
    },

    async prune(keep) {
      await handles.keepOnly(keep?.type === "excel" ? keep.id : null);
    },
  };
}
