import { fireEvent, screen } from "@testing-library/svelte";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { parseDetails } from "@/tracker/details";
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
    details: parseDetails(undefined),
    ...over,
  };
}

/** The outcome of a write the worker applied. */
export const doneOutcome = () => ({ status: "done", result: null });

export const clickButton = (name: RegExp | string) =>
  fireEvent.click(screen.getByRole("button", { name }));
