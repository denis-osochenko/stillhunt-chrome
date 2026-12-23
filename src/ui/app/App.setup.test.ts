// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeExcelFiles, fakeServices } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";
import App from "./App.svelte";

const STORAGE = "Where should your tracker live?";
const EXCEL_CHOICE = "Create or open your Excel tracker";

const snapshot = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot =>
  ({
    backend: "google-sheets",
    source: { name: "Job tracker 2026-12", id: "sheet1" },
    schema: null,
    rows: [],
    unknownLabels: [],
    readOnly: false,
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    ...over,
  }) as TrackerSnapshot;

/** What the worker answers when no tracker is connected. */
const unconnected = () =>
  snapshot({
    backend: null,
    source: null,
    error: { code: "NotConfigured", message: "No tracker is connected yet." },
  });

const excelSnap = () =>
  snapshot({
    backend: "excel",
    source: { name: "Job tracker 2026-12.xlsx", id: "gone" },
  });

/** The page's services with the stored snapshot and the Excel file fake. */
function page(stored: TrackerSnapshot | null, files = fakeExcelFiles()) {
  const services = fakeServices({
    rpc: vi.fn(async () => stored ?? unconnected()) as never,
    snapshots: {
      read: vi.fn(async () => stored),
      subscribe: vi.fn(() => () => {}),
    },
    files,
  });
  return { services, files };
}

beforeEach(() => {
  location.hash = "";
});

afterEach(() => {
  cleanup();
  location.hash = "";
});

describe("the set-up hash (excel PRD §6, §7.2)", () => {
  it("#setup shows set-up at the storage choice even with a tracker connected", async () => {
    location.hash = "#setup";
    const { services } = page(snapshot());
    render(App, { services, forceOnboarding: false } as never);
    expect(await screen.findByRole("heading", { name: STORAGE })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeTruthy();
  });

  it("Cancel from set-up opened on a connected tracker returns to the board", async () => {
    location.hash = "#setup";
    const { services } = page(snapshot());
    render(App, { services, forceOnboarding: false } as never);
    await fireEvent.click(
      await screen.findByRole("button", { name: "Cancel" }),
    );
    expect(location.hash).toBe("#board");
  });

  it("without a connected tracker, set-up has no Cancel", async () => {
    const { services } = page(null);
    render(App, { services, forceOnboarding: false } as never);
    expect(await screen.findByRole("heading", { name: STORAGE })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });
});

describe("a stored Excel tracker on a computer without its file (excel PRD §7.3)", () => {
  it("opens set-up at Create or open, naming the file", async () => {
    const files = fakeExcelFiles({ hasHandle: vi.fn(async () => false) });
    const { services } = page(excelSnap(), files);
    render(App, { services, forceOnboarding: false } as never);
    expect(
      await screen.findByRole("heading", { name: EXCEL_CHOICE }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Your tracker is the Excel file “Job tracker 2026-12.xlsx”. Open it on this computer.",
      ),
    ).toBeTruthy();
    expect(files.hasHandle).toHaveBeenCalledWith("gone");
  });

  it("with the file held on this computer, set-up does not open", async () => {
    const files = fakeExcelFiles({ hasHandle: vi.fn(async () => true) });
    const { services } = page(excelSnap(), files);
    render(App, { services, forceOnboarding: false } as never);
    await until(() => expect(files.hasHandle).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: EXCEL_CHOICE })).toBeNull();
    expect(screen.queryByRole("heading", { name: STORAGE })).toBeNull();
  });

  it("finishing set-up with another file opens the board", async () => {
    const files = fakeExcelFiles({
      hasHandle: vi.fn(async () => false),
      pickExisting: vi.fn(async () => ({ name: "Mine.xlsx" }) as never),
    });
    const { services } = page(excelSnap(), files);
    services.rpc = vi.fn(async (m: string) => {
      if (m === "tracker.inspectExcel")
        return {
          tab: "Tracker",
          isTracker: true,
          missingColumns: [],
          missingTabs: [],
          dataRows: 0,
          canEdit: true,
        };
      if (m === "tracker.open")
        return snapshot({
          backend: "excel",
          source: { name: "Mine.xlsx", id: "file-id" },
        });
      return excelSnap();
    }) as never;
    render(App, { services, forceOnboarding: false } as never);
    await fireEvent.click(
      await screen.findByRole("button", { name: "Open an existing tracker" }),
    );
    await fireEvent.click(
      await screen.findByRole("button", { name: "Continue" }),
    );
    await fireEvent.click(
      await screen.findByRole("button", { name: "Open board" }),
    );
    expect(location.hash).toBe("#board");
    expect(screen.queryByRole("heading", { name: EXCEL_CHOICE })).toBeNull();
  });
});
