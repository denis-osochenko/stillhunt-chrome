/** Shared setup of the popup's tests: a connected tracker and fake services. */
import { vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { PopupServices } from "@/ui/popup/services";
import { fakeSiteServices } from "./services";

export function popupSnap(
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My tracker", id: "sheet1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [
        { label: "Saved", category: "" },
        { label: "Applied", category: "" },
      ],
      categories: [],
    },
    rows: [],
    unknownLabels: [],
    readOnly: false,
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    details: [],
    ...over,
  };
}

/** Services of a popup on a tab, reading `s`; every write and link is a spy. */
export function popupServices(
  s: TrackerSnapshot | null,
  over: Partial<PopupServices> = {},
): PopupServices {
  return {
    rpc: vi.fn(async () => ({ status: "done", result: null })) as never,
    snapshots: { read: vi.fn(async () => s), subscribe: () => () => {} },
    sites: fakeSiteServices(),
    activeTab: vi.fn(async () => ({ id: 7, url: "https://x.test/job" })),
    drafts: {
      read: vi.fn(async () => null),
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    copy: vi.fn(async () => {}),
    openDetails: vi.fn(async () => {}),
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
}
