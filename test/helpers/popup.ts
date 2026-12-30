import { render, screen, within } from "@testing-library/svelte";
import { vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import Popup from "@/ui/popup/Popup.svelte";
import type { PopupServices } from "@/ui/popup/services";
import { fakeSiteServices } from "./services";

/** Visible text only: the hidden live region repeats every outcome. */
export const inMain = () =>
  within(document.querySelector("main") as HTMLElement);
/** The popup's live region. */
export const live = () => screen.getByRole("status");

/** A loaded, editable tracker with two labels and no rows. */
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

/** The popup on a job page, with services that record their calls. */
export function mountPopup(
  s: TrackerSnapshot | null = snap(),
  over: Partial<PopupServices> = {},
) {
  const services: PopupServices = {
    rpc: vi.fn(async () => ({ status: "done", result: null })) as never,
    snapshots: { read: vi.fn(async () => s), subscribe: () => () => {} },
    sites: fakeSiteServices(),
    files: { ask: vi.fn(async () => true) },
    activeTab: async () => ({ id: 1, url: "https://x.test/j" }),
    drafts: {
      read: async () => null,
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openDetails: vi.fn(async () => {}),
    copy: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  return services;
}
