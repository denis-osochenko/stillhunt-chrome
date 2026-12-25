import { fireEvent, screen } from "@testing-library/svelte";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";

/** A loaded, editable Google Sheets snapshot with the seed labels and categories. */
export function settingsSnap(
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My tracker", id: "sheet1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [...SEED_LABELS],
      categories: [...SEED_CATEGORIES],
    },
    rows: [],
    unknownLabels: [],
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    readOnly: false,
    ...over,
  };
}

/** The outcome of a write the worker applied. */
export const doneOutcome = () => ({ status: "done", result: null });

export const clickButton = (name: RegExp | string) =>
  fireEvent.click(screen.getByRole("button", { name }));

/** `settingsSnap` of an Excel tracker; with `code` the file state of that error. */
export const fileSettingsSnap = (
  code?: "FileAccess" | "FileProblem",
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot =>
  settingsSnap({
    backend: "excel-file",
    source: { name: "Job tracker.xlsx", id: "f1" },
    loadedAt: null,
    ...(code
      ? {
          error: {
            code,
            message: "Can't use “Job tracker.xlsx”: it can't be changed",
          },
        }
      : {}),
    ...over,
  });
