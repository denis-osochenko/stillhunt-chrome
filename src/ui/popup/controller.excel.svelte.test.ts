// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { DUPLICATE_HINT } from "@/ui/job-form/types";
import { fakeExcelFiles, fakeSiteServices } from "@@/test/helpers/services";
import { createPopup } from "./controller.svelte";
import type { PopupServices } from "./services";

const LABELS = [
  { label: "Saved", category: "" },
  { label: "Applied", category: "" },
];

function excel(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "excel",
    source: { name: "Job tracker 2026-12.xlsx", id: "h1" },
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
    loadedAt: null,
    stale: false,
    pendingWrites: 0,
    ...over,
  };
}

const withAccess = (over: Partial<TrackerSnapshot> = {}) =>
  excel({
    readOnly: true,
    stale: true,
    error: { code: "FileAccess", message: "x" },
    ...over,
  });

function setup(
  s: TrackerSnapshot | null,
  files = fakeExcelFiles(),
  answer?: (name: string) => Promise<unknown>,
) {
  const rpc = vi.fn(async (name: string) =>
    answer !== undefined
      ? answer(name)
      : name === "tracker.insertRow"
        ? { status: "done", result: null }
        : s,
  );
  const services: PopupServices = {
    rpc: rpc as never,
    snapshots: {
      read: vi.fn(async () => s),
      subscribe: vi.fn(() => () => {}),
    },
    sites: fakeSiteServices(),
    files,
    activeTab: vi.fn(async () => ({ id: 7, url: "https://x.test/job" })),
    drafts: {
      read: vi.fn(async () => null),
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    close: vi.fn(),
  };
  const ctl = createPopup(services);
  return { ctl, rpc, services, files };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("a file that cannot be used", () => {
  it("shows the reason and Set up again, and no form", async () => {
    const t = setup(
      excel({
        readOnly: true,
        error: {
          code: "FileMissing",
          message: "it was moved, renamed or deleted",
        },
      }),
    );
    await t.ctl.init();
    expect(t.ctl.view).toBe("problem");
    expect(t.ctl.problem).toBe(
      "Can't use “Job tracker 2026-12.xlsx”: it was moved, renamed or deleted.",
    );
    await t.ctl.setUp();
    expect(t.services.openOptions).toHaveBeenCalledWith(true);
    t.ctl.destroy();
  });
});

describe("a computer that never opened the file (excel PRD §7.3)", () => {
  const missing = () =>
    excel({
      readOnly: true,
      stale: true,
      error: {
        code: "FileMissing",
        message: "it was moved, renamed or deleted",
      },
    });

  it("shows the file's name and Set up tracker, not the file problem, when no handle is stored here", async () => {
    const files = fakeExcelFiles({ hasHandle: vi.fn(async () => false) });
    const t = setup(missing(), files);
    await t.ctl.init();
    expect(files.hasHandle).toHaveBeenCalledWith("h1");
    expect(t.ctl.view).toBe("elsewhere");
    expect(t.ctl.sheetName).toBe("Job tracker 2026-12.xlsx");
    await t.ctl.setUp();
    expect(t.services.openOptions).toHaveBeenCalledWith(true);
    t.ctl.destroy();
  });

  it("keeps the file problem when this computer holds the file", async () => {
    const t = setup(missing());
    await t.ctl.init();
    expect(t.ctl.view).toBe("problem");
    t.ctl.destroy();
  });
});

describe("access withdrawn", () => {
  it("keeps the form, and asks for the file inside Add before the write", async () => {
    const t = setup(withAccess());
    await t.ctl.init();
    expect(t.ctl.view).toBe("form");
    t.ctl.setField("company", "Acme");
    t.ctl.setField("title", "Dev");
    await t.ctl.submit();
    expect(t.files.allowAccess).toHaveBeenCalledWith("h1");
    const order = t.rpc.mock.calls.map((c) => c[0]);
    expect(order.indexOf("tracker.reconnect")).toBeLessThan(
      order.indexOf("tracker.insertRow"),
    );
    t.ctl.destroy();
  });

  it("fails the add and keeps what was typed when Chrome refuses", async () => {
    const files = fakeExcelFiles({
      allowAccess: vi.fn(async () => {
        throw new TrackerError("FileAccess", "refused");
      }),
    });
    const t = setup(withAccess(), files);
    await t.ctl.init();
    t.ctl.setField("company", "Acme");
    t.ctl.setField("title", "Dev");
    await t.ctl.submit();
    expect(t.rpc).not.toHaveBeenCalledWith(
      "tracker.insertRow",
      expect.anything(),
    );
    expect(t.ctl.status.kind).toBe("failed");
    expect(t.ctl.status.text).toContain(
      `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    );
    expect(t.ctl.form.company).toBe("Acme");
    t.ctl.destroy();
  });

  it("asks for the file before the board opens", async () => {
    const t = setup(withAccess());
    await t.ctl.init();
    await t.ctl.openBoard();
    expect(t.files.allowAccess).toHaveBeenCalledWith("h1");
    expect(t.services.openBoard).toHaveBeenCalled();
    expect(
      vi.mocked(t.files.allowAccess).mock.invocationCallOrder[0],
    ).toBeLessThan(
      vi.mocked(t.services.openBoard).mock.invocationCallOrder[0] ?? 0,
    );
    t.ctl.destroy();
  });
});

describe("access after a restart (excel PRD §7.1)", () => {
  // The stored copy is clean: nothing says access was withdrawn, as after a browser restart.
  it("asks for the file before the add, and the add then lands", async () => {
    let granted = false;
    const files = fakeExcelFiles({
      allowAccess: vi.fn(async () => {
        granted = true;
      }),
    });
    const t = setup(excel(), files, async (name) => {
      if (name !== "tracker.insertRow") return excel();
      if (!granted) throw new TrackerError("FileAccess", "refused");
      return { status: "done", result: null };
    });
    await t.ctl.init();
    t.ctl.setField("company", "Acme");
    t.ctl.setField("title", "Dev");
    await t.ctl.submit();
    expect(files.allowAccess).toHaveBeenCalledWith("h1");
    expect(
      vi.mocked(files.allowAccess).mock.invocationCallOrder[0],
    ).toBeLessThan(t.rpc.mock.invocationCallOrder[0] ?? 0);
    expect(t.ctl.added).toMatchObject({ company: "Acme", title: "Dev" });
    t.ctl.destroy();
  });

  it("asks for the file before the board opens, though the stored copy is clean", async () => {
    const t = setup(excel());
    await t.ctl.init();
    await t.ctl.openBoard();
    expect(t.files.allowAccess).toHaveBeenCalledWith("h1");
    t.ctl.destroy();
  });
});

describe("Excel wording", () => {
  it("uses the file's duplicate hint and no link", async () => {
    const t = setup(excel());
    await t.ctl.init();
    expect(t.ctl.isExcel).toBe(true);
    expect(t.ctl.duplicateHint).toBe(
      "Change the company or title to add a different role. To update this one, find it on the board.",
    );
    t.ctl.destroy();
  });

  it("keeps the Google duplicate hint for a Google Sheet", async () => {
    const t = setup(excel({ backend: "google-sheets" }));
    await t.ctl.init();
    expect(t.ctl.isExcel).toBe(false);
    expect(t.ctl.duplicateHint).toBe(DUPLICATE_HINT);
    t.ctl.destroy();
  });
});

describe("watch", () => {
  it("reads the file every 2 s while the popup is open on an Excel file", async () => {
    const t = setup(excel());
    await t.ctl.init();
    t.rpc.mockClear();
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.rpc).toHaveBeenCalledWith("tracker.refresh", undefined);
    t.ctl.destroy();
  });
});
