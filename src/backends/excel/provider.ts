/** The Excel file backend behind the provider interface, and the preview of a picked file. */
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { CATEGORIES_TITLE } from "@/tracker/categories";
import { mapHeader } from "@/tracker/columns";
import type { BackendProvider, TrackerPreview } from "../types";
import { ExcelBackend } from "./backend";
import { newTrackerFile } from "./create";
import {
  FileError,
  noFileError,
  problemError,
  readContent,
  writeContent,
  type FileHandleLike,
} from "./file";
import { checkKeepable } from "./references";
import { SETTINGS_TITLE, STATUSES_TITLE, Workbook } from "./workbook";

/** What opening a file as the tracker would add, or why it is refused. Reads only. */
function refusal(name: string, e: FileError): TrackerError {
  const message = {
    password: `“${name}” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    unreadable: `“${name}” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    unsupported: `“${name}” contains ${e.what}, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
  }[e.kind as string];
  return message === undefined
    ? problemError(name, e)
    : new TrackerError("FileProblem", message);
}

export async function inspectFile(
  handle: FileHandleLike,
): Promise<TrackerPreview> {
  try {
    const book = await Workbook.open((await readContent(handle)).bytes);
    await checkKeepable(book);
    const main = book.main;
    const table = book.table(main);
    const { columns, missing } = mapHeader(table[0] ?? []);
    return {
      tab: main.name,
      isTracker: columns.Company !== undefined && columns.Title !== undefined,
      missingColumns: missing,
      missingTabs: (
        [
          ["Statuses", STATUSES_TITLE],
          ["Categories", CATEGORIES_TITLE],
          ["Settings", SETTINGS_TITLE],
        ] as const
      )
        .filter(([, title]) => !book.side(title))
        .map(([name]) => name),
      dataRows: table
        .slice(1)
        .filter((row) => row.some((c) => String(c ?? "").trim() !== "")).length,
      canEdit: true,
    };
  } catch (e) {
    if (e instanceof FileError) throw refusal(handle.name, e);
    if (e instanceof TrackerError) throw e;
    console.warn("Could not read the Excel file", e);
    throw refusal(handle.name, new FileError("unreadable"));
  }
}

/** `openHandle` finds the handle the file picker gave for a config id; null on a computer without it. */
export function excelProvider(
  openHandle: (id: string) => Promise<FileHandleLike | null>,
): BackendProvider {
  const required = async (id: string): Promise<FileHandleLike> => {
    const handle = await openHandle(id);
    if (!handle) throw new TrackerError("NoFile", "Pick the file again.");
    return handle;
  };
  return {
    type: "excel",
    build(config) {
      if (!config.id) throw noFileError(config.name ?? "");
      return new ExcelBackend(() => openHandle(config.id), config.name ?? "");
    },
    async create(opts) {
      const id = opts.fileId ?? "";
      const handle = await required(id);
      try {
        await writeContent(handle, await newTrackerFile(opts.statusMode));
      } catch (e) {
        if (e instanceof FileError) throw problemError(handle.name, e);
        throw e;
      }
      return { type: "excel", id, name: handle.name };
    },
    inspect: async (id) => inspectFile(await required(id)),
  };
}
