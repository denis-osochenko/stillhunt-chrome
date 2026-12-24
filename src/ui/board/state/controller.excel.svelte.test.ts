// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  controllerRow,
  controllerSnap,
  createControllerSetup,
  failed,
  GLOBEX,
  NOON,
  queued,
} from "@@/test/helpers/board";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { rowKey } from "@/tracker/keys";

const { setup, destroyAll } = createControllerSetup();

beforeEach(() => {
  vi.useFakeTimers();
  fakeBrowser.reset();
});
afterEach(() => {
  destroyAll();
  vi.useRealTimers();
});

const NAME = "Job tracker.xlsx";
/** An Excel-file snapshot of one row, as the worker publishes it. */
const excelSnap = (over: Partial<TrackerSnapshot> = {}) =>
  controllerSnap([controllerRow("Acme", ["Saved"], 2)], {
    backend: "excel-file",
    source: { name: NAME, id: "f1" },
    ...over,
  });
const vis = (v: "hidden" | "visible") => {
  Object.defineProperty(document, "visibilityState", {
    value: v,
    configurable: true,
  });
  document.dispatchEvent(new Event("visibilitychange"));
};

describe("the read-only lock of a sick file (PRD §7.1, §7.2)", () => {
  it("merges readOnly into the snapshot the pages see when the file has a problem", async () => {
    const t = setup({
      server: excelSnap({
        error: { code: "NotFound", message: "gone", reason: "moved" },
      }),
    });
    await t.ctl.init();
    expect(t.ctl.snapshot?.readOnly).toBe(true);
    // The merged copy keeps everything else.
    expect(t.ctl.snapshot?.source?.name).toBe(NAME);
    expect(t.ctl.snapshot?.rows).toHaveLength(1);
  });

  it("leaves a healthy Excel snapshot writable", async () => {
    const t = setup({ server: excelSnap() });
    await t.ctl.init();
    expect(t.ctl.snapshot?.readOnly).toBe(false);
  });

  it("leaves Google snapshots alone, view-only as the worker says", async () => {
    const t = setup({ server: controllerSnap([], { readOnly: true }) });
    await t.ctl.init();
    expect(t.ctl.snapshot?.readOnly).toBe(true);
    const u = setup();
    await u.ctl.init();
    expect(u.ctl.snapshot?.readOnly).toBe(false);
  });
});

describe("the 2 s read of the open file (PRD §5)", () => {
  it("reads the Excel file again within 2 s while the page is visible", async () => {
    const t = setup({ server: excelSnap() });
    await t.ctl.init();
    const before = t.calls("tracker.load").length;
    expect(before).toBeGreaterThan(0);
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.calls("tracker.load")).toHaveLength(before + 1);
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.calls("tracker.load")).toHaveLength(before + 2);
  });

  it("keeps reading while the file has a problem, so a fix restores the board", async () => {
    const t = setup({
      server: excelSnap({ error: { code: "NotFound", message: "gone" } }),
    });
    await t.ctl.init();
    const before = t.calls("tracker.load").length;
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.calls("tracker.load")).toHaveLength(before + 1);
  });

  it("does not poll a Google tracker", async () => {
    const t = setup();
    await t.ctl.init();
    const before = t.calls("tracker.load").length;
    await vi.advanceTimersByTimeAsync(6000);
    expect(t.calls("tracker.load")).toHaveLength(before);
  });

  it("stops while the page is hidden and starts again when it shows", async () => {
    const t = setup({ server: excelSnap() });
    await t.ctl.init();
    const before = t.calls("tracker.load").length;
    vis("hidden");
    await vi.advanceTimersByTimeAsync(6000);
    expect(t.calls("tracker.load")).toHaveLength(before);
    vis("visible");
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.calls("tracker.load")).toHaveLength(before + 1);
  });

  it("stops for good once destroyed", async () => {
    const t = setup({ server: excelSnap() });
    await t.ctl.init();
    const before = t.calls("tracker.load").length;
    t.ctl.destroy();
    await vi.advanceTimersByTimeAsync(6000);
    expect(t.calls("tracker.load")).toHaveLength(before);
  });
});

describe("the Excel file's conflict wording (PRD §8.2)", () => {
  it("a refused move says the company changed in the file", async () => {
    const t = setup({
      server: excelSnap(),
      handlers: { "tracker.setStatus": () => failed("Conflict", "moved on") },
    });
    await t.ctl.init();
    await t.ctl.move(rowKey("Acme", ""), "Rejected");
    expect(t.ctl.toasts[0]?.text).toBe(
      "Acme changed in the file. Showing its current status.",
    );
  });

  it("a failed write nobody waited for says the same", async () => {
    const t = setup({
      server: excelSnap({
        failed: [
          {
            id: "w1",
            type: "setStatus",
            key: GLOBEX,
            company: "Globex",
            error: { code: "Conflict", message: "moved on" },
            at: NOON,
          },
        ],
      }),
    });
    await t.ctl.init();
    expect(t.ctl.toasts[0]?.text).toBe(
      "Globex changed in the file. Showing its current status.",
    );
  });

  it("a queued write still toasts its plain text", async () => {
    const t = setup({
      server: excelSnap(),
      handlers: { "tracker.setStatus": () => queued("q9") },
    });
    await t.ctl.init();
    await t.ctl.move(rowKey("Acme", ""), "Rejected");
    expect(t.ctl.toasts[0]?.text).toBe("Moved Acme to Rejected");
  });
});
