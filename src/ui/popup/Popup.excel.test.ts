// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { row } from "@@/test/helpers/board";
import { duplicateHint } from "@/ui/job-form/types";
import { fakeFileServices, fakeSiteServices } from "@@/test/helpers/services";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(() => {
  cleanup();
});

const inMain = () => within(document.querySelector("main") as HTMLElement);
const live = () => screen.getByRole("status");

const LABELS = [
  { label: "Saved", category: "Saved" },
  { label: "Applied", category: "Applied" },
];

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My tracker", id: "sheet1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: LABELS,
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

/** A snapshot with one row, Acme / Dev, for the duplicate notice. */
const tracked = (over: Partial<TrackerSnapshot> = {}) =>
  snap({ rows: [row("Acme", ["Applied"], 2)], ...over });

function mountPopup(
  s: TrackerSnapshot | null,
  over: Partial<PopupServices> = {},
) {
  const services: PopupServices = {
    rpc: vi.fn(async () => ({ status: "done", result: null })) as never,
    snapshots: { read: vi.fn(async () => s), subscribe: () => () => {} },
    sites: fakeSiteServices(),
    files: fakeFileServices(),
    activeTab: async () => ({ id: 1, url: "https://x.test/j" }),
    drafts: {
      read: async () => null,
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  return services;
}

describe("Popup with an Excel file", () => {
  const XL = {
    backend: "excel-file" as const,
    source: { name: "Job tracker 2026-12.xlsx", id: "f1" },
  };
  // The background reload and the add answer from here.
  const fileRpc = (
    s: TrackerSnapshot,
    outcome: unknown = { status: "done", result: null },
  ) =>
    vi.fn(async (m: string) => (m === "tracker.load" ? s : outcome)) as never;
  it("a file never opened here shows set-up with the file line", async () => {
    const s = snap({ ...XL, error: { code: "FileNotHere", message: "x" } });
    mountPopup(s, { rpc: fileRpc(s) });
    expect(
      await inMain().findByText(
        "Your tracker is the Excel file “Job tracker 2026-12.xlsx”. Open it on this computer.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    expect(screen.getByRole("button", { name: "Set up tracker" })).toBeTruthy();
  });

  it("a file problem shows its notice and Set up again, and no form", async () => {
    const s = snap({
      ...XL,
      readOnly: true,
      loadedAt: new Date(2026, 11, 25, 14, 2).getTime(),
      error: {
        code: "FileMissing",
        message: "it was moved, renamed or deleted",
      },
    });
    const services = mountPopup(s, { rpc: fileRpc(s) });
    expect(
      await inMain().findByText(
        "Can't use “Job tracker 2026-12.xlsx”: it was moved, renamed or deleted. Showing the copy from 14:02.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(services.openOptions).toHaveBeenCalledWith(true);
  });

  it("the another-computer line is a status notice (PRD §14.2)", async () => {
    const s = snap({ ...XL, error: { code: "FileNotHere", message: "x" } });
    mountPopup(s, { rpc: fileRpc(s) });
    const line = await inMain().findByText(
      "Your tracker is the Excel file “Job tracker 2026-12.xlsx”. Open it on this computer.",
    );
    expect(line.getAttribute("role")).toBe("status");
  });

  it("the file problem notice is an alert (PRD §14.2)", async () => {
    const s = snap({
      ...XL,
      readOnly: true,
      loadedAt: new Date(2026, 11, 25, 14, 2).getTime(),
      error: {
        code: "FileMissing",
        message: "it was moved, renamed or deleted",
      },
    });
    mountPopup(s, { rpc: fileRpc(s) });
    const notice = await inMain().findByText(
      "Can't use “Job tracker 2026-12.xlsx”: it was moved, renamed or deleted. Showing the copy from 14:02.",
    );
    expect(notice.getAttribute("role")).toBe("alert");
  });

  it("withdrawn access keeps the form; a refused add says so and keeps what was typed", async () => {
    const s = tracked({
      ...XL,
      rows: [],
      readOnly: true,
      error: { code: "FileAccess", message: "x" },
    });
    const services = mountPopup(s, {
      rpc: fileRpc(s),
      files: fakeFileServices({ request: vi.fn(async () => false) }),
    });
    await fireEvent.input(await screen.findByLabelText(/^Company/), {
      target: { value: "Ajaib" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    expect(
      await inMain().findByText(
        "Allow access to “Job tracker 2026-12.xlsx” to add jobs. What you typed is kept.",
      ),
    ).toBeTruthy();
    expect(services.files.request).toHaveBeenCalledWith("f1");
    expect(services.rpc).not.toHaveBeenCalledWith(
      "tracker.insertRow",
      expect.anything(),
    );
    expect((screen.getByLabelText(/^Company/) as HTMLInputElement).value).toBe(
      "Ajaib",
    );
  });

  it("the header names the file in full, as plain text with its full name as tooltip", async () => {
    const s = tracked({ ...XL, rows: [] });
    mountPopup(s, { rpc: fileRpc(s) });
    const name = await screen.findByTitle("Job tracker 2026-12.xlsx");
    expect(name.tagName).toBe("STRONG");
    expect(name.textContent).toBe("Job tracker 2026-12.xlsx");
    expect(name.closest("a")).toBeNull();
  });

  it("after an add the footer holds Add another alone, filled, and no sheet button", async () => {
    const s = tracked({ ...XL, rows: [] });
    mountPopup(s, { rpc: fileRpc(s) });
    await fireEvent.input(await screen.findByLabelText(/^Company/), {
      target: { value: "Ajaib" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    expect(
      await inMain().findByText("Added to Job tracker 2026-12.xlsx."),
    ).toBeTruthy();
    const footer = document.querySelector(".pp-footer") as HTMLElement;
    const buttons = within(footer).getAllByRole("button");
    expect(buttons.map((b) => b.textContent?.trim())).toEqual(["Add another"]);
    expect(buttons[0]?.classList.contains("primary")).toBe(true);
    expect(screen.queryByRole("button", { name: "Open sheet" })).toBeNull();
  });

  it("the duplicate notice gives the board hint and no Open sheet", async () => {
    const s = tracked({ ...XL });
    mountPopup(s, { rpc: fileRpc(s) });
    await fireEvent.input(await screen.findByLabelText(/^Company/), {
      target: { value: "Acme" },
    });
    const notice = document.querySelector(".sh-notice") as HTMLElement;
    expect(notice.querySelector(".dup-hint")?.textContent).toBe(
      duplicateHint("popup", "file"),
    );
    expect(
      within(notice).queryByRole("button", { name: "Open sheet" }),
    ).toBeNull();
    expect(live().textContent).toContain(duplicateHint("popup", "file"));
  });
});
