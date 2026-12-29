import { render } from "@testing-library/svelte";
import { vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import Popup from "@/ui/popup/Popup.svelte";
import type { PopupServices } from "@/ui/popup/services";
import { fakeSiteServices } from "./services";

export function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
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
    ...over,
  };
}

/** Renders the popup over `s` with recording fake services. */
export function mountPopup(
  s: TrackerSnapshot | null = snap(),
  over: Partial<PopupServices> = {},
) {
  const services: PopupServices = {
    rpc: vi.fn(async () => ({ status: "done", result: null })) as never,
    snapshots: { read: vi.fn(async () => s), subscribe: () => () => {} },
    sites: fakeSiteServices(),
    activeTab: async () => ({ id: 1, url: "https://x.test/j" }),
    drafts: {
      read: async () => null,
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    copy: vi.fn(async () => {}),
    openDetails: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  return services;
}
