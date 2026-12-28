/** Set-up shared by the popup's component tests. */
import { render, screen, within } from "@testing-library/svelte";
import { vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import Popup from "@/ui/popup/Popup.svelte";
import type { PopupServices } from "@/ui/popup/services";
import { fakeSiteServices } from "./services";

/** Visible text only: the hidden live region repeats every outcome. */
export const inMain = () =>
  within(document.querySelector("main") as HTMLElement);
export const live = () => screen.getByRole("status");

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
    copyText: vi.fn(async () => {}),
    openDetails: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  return services;
}
