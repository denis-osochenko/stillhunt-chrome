// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  emptySnapshot,
  type TrackerSnapshot,
} from "@/service/contract/snapshot";
import { watchTrackerFile, WATCH_MS } from "./file-watch";

const excel = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot => ({
  ...emptySnapshot(
    { code: "Unknown", message: "" },
    { pendingWrites: 0, droppedWrites: 0 },
  ),
  backend: "excel",
  source: { id: "f1", name: "Jobs.xlsx" },
  error: undefined,
  stamp: "1:1",
  ...over,
});

describe("watchTrackerFile", () => {
  let snapshot: TrackerSnapshot;
  let stamp: string | null;
  const reload = vi.fn(async () => {});
  let stop: () => void;
  const tick = (n = 1) => vi.advanceTimersByTimeAsync(n * WATCH_MS);

  beforeEach(() => {
    vi.useFakeTimers();
    reload.mockClear();
    snapshot = excel();
    stamp = "1:1";
    stop = watchTrackerFile({
      files: { stamp: async () => stamp },
      snapshot: () => snapshot,
      reload,
    });
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
  });

  it("asks for one read when the file changed", async () => {
    await tick(2);
    expect(reload).not.toHaveBeenCalled();
    stamp = "2:1";
    await tick(3);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("does nothing after a save of its own", async () => {
    await tick();
    stamp = "2:1";
    snapshot = excel({ stamp: "2:1" });
    await tick(2);
    expect(reload).not.toHaveBeenCalled();
  });

  it("does not repeat a failed read until the file changes, or is back", async () => {
    snapshot = excel({ error: { code: "FileMissing", message: "" } });
    stamp = "!NotFoundError";
    await tick(3);
    expect(reload).not.toHaveBeenCalled();
    stamp = "1:1";
    await tick(3);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("keeps the notice of a failed save when an own save came just before it", async () => {
    await tick();
    stamp = "2:1";
    snapshot = excel({
      stamp: "2:1",
      error: { code: "FileBusy", message: "" },
    });
    await tick(3);
    expect(reload).not.toHaveBeenCalled();
    stamp = "3:1";
    await tick(3);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reads what another program saved while our save failed", async () => {
    await tick();
    stamp = "7:7";
    snapshot = excel({ error: { code: "FileBusy", message: "" } });
    await tick(3);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("reads again when the page becomes visible", () => {
    document.dispatchEvent(new Event("visibilitychange"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("leaves a Google Sheets tracker alone", async () => {
    snapshot = { ...excel(), backend: "google-sheets" };
    stamp = "9:9";
    await tick(2);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(reload).not.toHaveBeenCalled();
  });
});
