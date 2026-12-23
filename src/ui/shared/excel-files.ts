/**
 * The options page's side of the Excel file (excel PRD §4.2–§4.4, §14.3): the
 * browser's pickers, looked up at the moment of the click, and the handle
 * store the worker reads from.
 */
import { ensureAccess, type FileHandle } from "@/backends/excel/file";
import { loadHandle, saveHandle } from "@/platform/file-handles";

export interface ExcelFiles {
  /** False when the browser has no file pickers (excel PRD §4.1: the Excel card is disabled). */
  supported(): boolean;
  /** The system save dialog with `suggestedName` filled in; null when the dialog is closed. */
  pickNew(suggestedName: string): Promise<FileSystemFileHandle | null>;
  /** The system open dialog, .xlsx only; null when the dialog is closed. */
  pickExisting(): Promise<FileSystemFileHandle | null>;
  /** Stores the handle under a new id (the tracker's config id) and returns the id. */
  store(handle: FileSystemFileHandle): Promise<string>;
  /** Whether this browser holds the handle stored under `fileId`; false on a computer that never opened the file (excel PRD §7.3). */
  hasHandle(fileId: string): Promise<boolean>;
  /** Asks for read-write access to a stored file inside the caller's click; throws FileAccess when refused. */
  allowAccess(fileId: string): Promise<void>;
}

const XLSX = {
  description: "Excel workbook",
  accept: {
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
      ".xlsx",
    ],
  },
};

type PickerWindow = {
  showSaveFilePicker?: (opts: unknown) => Promise<FileSystemFileHandle>;
  showOpenFilePicker?: (opts: unknown) => Promise<FileSystemFileHandle[]>;
};

/** A dialog the user closed comes back as AbortError: that is not a failure (excel PRD §4.3). */
function closed(e: unknown): boolean {
  return (
    typeof e === "object" &&
    e !== null &&
    (e as { name?: unknown }).name === "AbortError"
  );
}

export function browserExcelFiles(): ExcelFiles {
  // Looked up at each call, never cached: tests replace these functions on window.
  const w = (): PickerWindow => window as unknown as PickerWindow;
  return {
    supported: () =>
      typeof w().showSaveFilePicker === "function" &&
      typeof w().showOpenFilePicker === "function",
    async pickNew(suggestedName) {
      const pick = w().showSaveFilePicker;
      if (typeof pick !== "function")
        throw new Error("This browser cannot pick files");
      try {
        return await pick({ suggestedName, types: [XLSX] });
      } catch (e) {
        if (closed(e)) return null;
        throw e;
      }
    },
    async pickExisting() {
      const pick = w().showOpenFilePicker;
      if (typeof pick !== "function")
        throw new Error("This browser cannot pick files");
      try {
        const [handle] = await pick({ multiple: false, types: [XLSX] });
        return handle ?? null;
      } catch (e) {
        if (closed(e)) return null;
        throw e;
      }
    },
    async store(handle) {
      const id = crypto.randomUUID();
      await saveHandle(id, handle);
      return id;
    },
    async hasHandle(fileId) {
      return (await loadHandle(fileId)) !== null;
    },
    async allowAccess(fileId) {
      const handle = await loadHandle(fileId);
      if (handle === null) throw new Error("No file is stored for this id");
      await ensureAccess(handle as FileHandle);
    },
  };
}
