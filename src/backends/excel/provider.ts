import { TrackerError } from "@/errors";
import { mapHeader } from "@/tracker/columns";
import { SEED_SETTINGS } from "@/tracker/settings";
import { settingsTable } from "@/tracker/tabs";
import type { StatusMode } from "@/tracker/types";
import type { BackendProvider, TrackerPreview } from "../types";
import { ExcelBackend } from "./backend";
import { LocalFile, type FileHandle } from "./local-file";
import { emptyWorkbook } from "./provision";
import { addMissing, tidy } from "./tidy";
import { TrackerFile } from "./tracker-file";

/** What opening the file as a tracker would add. Reads only; refuses a file a later save could damage. */
export async function inspectFile(disk: LocalFile): Promise<TrackerPreview> {
  const file = await TrackerFile.read((await disk.read()).bytes);
  const { main } = file.doc.tables;
  const { columns, missing } = mapHeader(main[0] ?? []);
  const preview: TrackerPreview = {
    tab: file.main.name,
    isTracker: columns.Company !== undefined && columns.Title !== undefined,
    missingColumns: missing,
    missingTabs: (
      [
        ["Statuses", "statuses"],
        ["Categories", "categories"],
        ["Settings", "settings"],
      ] as const
    )
      .filter(([, tab]) => file.sideInfo(tab) === undefined)
      .map(([name]) => name),
    dataRows: main
      .slice(1)
      .filter((row) => row.some((c) => String(c ?? "").trim() !== "")).length,
    canEdit: true,
  };
  await file.checkReferences();
  return preview;
}

/** The bytes of a new tracker (Excel PRD §9). */
export async function newTracker(statusMode: StatusMode): Promise<Uint8Array> {
  const file = await TrackerFile.read(await emptyWorkbook());
  await addMissing(file, { columns: true });
  await file.writeSide(
    "settings",
    settingsTable({ statusMode, ...SEED_SETTINGS }),
  );
  await file.refresh();
  await tidy(file);
  return file.save();
}

/** Where the pages store the handle of a chosen file, under the tracker's id. */
export interface FileHandles<T extends FileHandle = FileHandle> {
  get(id: string): Promise<T | undefined>;
  put(id: string, handle: T): Promise<void>;
  keepOnly(id: string | null): Promise<void>;
}

/** Excel files on this computer. */
export function excelProvider<T extends FileHandle>(
  handles: FileHandles<T>,
): BackendProvider {
  const open = async (
    id: string,
    mode?: "read" | "readwrite",
  ): Promise<LocalFile> => {
    const handle = await handles.get(id);
    if (handle === undefined)
      throw new TrackerError(
        "FileNotHere",
        "The file has not been opened on this computer.",
      );
    return new LocalFile(handle, mode);
  };
  return {
    type: "excel",
    direct: true,
    build: (config) => new ExcelBackend(() => open(config.id)),
    async create({ statusMode, fileId }) {
      if (fileId === undefined)
        throw new TrackerError("BadRequest", "No file was chosen.");
      const file = await open(fileId);
      await file.write(await newTracker(statusMode), null);
      return { type: "excel", id: fileId, name: file.name };
    },
    inspect: async (id) => inspectFile(await open(id, "read")),
    // The tracker another computer of this Chrome profile set up, opened here:
    // it keeps its id, or that computer would have to open its file again.
    async claim(config, previous) {
      const handle = await handles.get(config.id);
      if (
        handle === undefined ||
        previous?.type !== "excel" ||
        previous.name !== config.name ||
        (await handles.get(previous.id)) !== undefined
      )
        return config;
      await handles.put(previous.id, handle);
      return previous;
    },
    release: (keep) => handles.keepOnly(keep),
  };
}
