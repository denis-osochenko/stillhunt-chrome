// @vitest-environment happy-dom
import { render, screen, fireEvent } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeExcelFiles, fakeSiteServices } from "@@/test/helpers/services";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

const excel = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot => ({
  backend: "excel",
  source: { name: "Job tracker 2026-12.xlsx", id: "h1" },
  schema: {
    columns: {},
    extraHeaders: [],
    statusMode: "single",
    labels: [{ label: "Saved", category: "" }],
    categories: [],
  },
  rows: [],
  unknownLabels: [],
  readOnly: false,
  loadedAt: null,
  stale: false,
  pendingWrites: 0,
  ...over,
});

function services(s: TrackerSnapshot): PopupServices {
  return {
    rpc: vi.fn(async () => s) as never,
    snapshots: { read: async () => s, subscribe: () => () => {} },
    sites: fakeSiteServices(),
    files: fakeExcelFiles(),
    activeTab: async () => ({ id: 7, url: "https://x.test/job" }),
    drafts: {
      read: async () => null,
      write: async () => {},
      drop: async () => {},
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    close: vi.fn(),
  };
}

describe("Popup for an Excel file", () => {
  it("states the file problem with Set up again and no form", async () => {
    const svc = services(
      excel({
        readOnly: true,
        error: { code: "FileInUse", message: "another program is using it" },
      }),
    );
    render(Popup, { props: { services: svc } });
    expect(
      await screen.findByText(
        "Can't use “Job tracker 2026-12.xlsx”: another program is using it.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add to tracker" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(svc.openOptions).toHaveBeenCalledWith(true);
  });

  it("names the file and offers Set up tracker on a computer that never opened it (excel PRD §7.3)", async () => {
    const svc = {
      ...services(
        excel({
          readOnly: true,
          stale: true,
          error: { code: "FileMissing", message: "x" },
        }),
      ),
      files: fakeExcelFiles({ hasHandle: vi.fn(async () => false) }),
    };
    render(Popup, { props: { services: svc } });
    expect(
      await screen.findByText(
        "Your tracker is the Excel file “Job tracker 2026-12.xlsx”. Open it on this computer.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText(/was moved, renamed or deleted/)).toBeNull();
    await fireEvent.click(
      screen.getByRole("button", { name: "Set up tracker" }),
    );
    expect(svc.openOptions).toHaveBeenCalledWith(true);
  });

  it("shows the file name as plain text in the header", async () => {
    render(Popup, { props: { services: services(excel()) } });
    expect(
      await screen.findByText("Job tracker 2026-12.xlsx", { exact: false }),
    ).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
  });
});
