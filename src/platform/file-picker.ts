/** Chrome's file dialogs and its question for access; only a page may open either, from a click (PRD §12). */
import type { TrackerFileHandle } from "@/backends/excel/tracker-file";

const EXCEL_TYPE = {
  description: "Excel file",
  accept: {
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": [
      ".xlsx",
    ],
  },
};

/** Both dialogs exist. Looked up at each call, never kept: tests replace them. */
export const canOpenFiles = (): boolean =>
  typeof window.showOpenFilePicker === "function" &&
  typeof window.showSaveFilePicker === "function";

/** null: the user closed the dialog. */
async function closedIsNull<T>(pick: Promise<T>): Promise<T | null> {
  try {
    return await pick;
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") return null;
    throw e;
  }
}

export async function pickNewFile(
  suggestedName: string,
): Promise<TrackerFileHandle | null> {
  if (!window.showSaveFilePicker) throw new Error("No file dialog");
  return closedIsNull(
    window.showSaveFilePicker({ suggestedName, types: [EXCEL_TYPE] }),
  );
}

export async function pickExistingFile(): Promise<TrackerFileHandle | null> {
  if (!window.showOpenFilePicker) throw new Error("No file dialog");
  const picked = await closedIsNull(
    window.showOpenFilePicker({
      types: [EXCEL_TYPE],
      excludeAcceptAllOption: true,
      multiple: false,
    }),
  );
  return picked?.[0] ?? null;
}

/** Whether the file may be changed, after asking if Chrome wants to. */
export async function askAccess(handle: TrackerFileHandle): Promise<boolean> {
  try {
    return (
      (await handle.requestPermission({ mode: "readwrite" })) === "granted"
    );
  } catch {
    return false; // no click, or Chrome refuses to ask
  }
}
