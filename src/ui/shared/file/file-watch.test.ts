import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { createFileWatch, WATCH_EVERY_MS } from "./file-watch";

const snap = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot =>
  ({
    backend: "excel-file",
    source: { id: "a", name: "a.xlsx" },
    fileStamp: "1:10",
    ...over,
  }) as TrackerSnapshot;

function setup(first: TrackerSnapshot | null = snap()) {
  const state = { snapshot: first, stamp: "ok:1:10" };
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener: (_: string, cb: () => void) => void listeners.add(cb),
    removeEventListener: (_: string, cb: () => void) =>
      void listeners.delete(cb),
  };
  const probe = vi.fn(async () => state.stamp as `ok:${string}`);
  const load = vi.fn();
  const watch = createFileWatch({
    probe,
    snapshot: () => state.snapshot,
    load,
    doc: doc as unknown as Document,
  });
  watch.start();
  const tick = (n = 1) => vi.advanceTimersByTimeAsync(n * WATCH_EVERY_MS);
  const show = async () => {
    for (const cb of listeners) cb();
    await vi.advanceTimersByTimeAsync(0);
  };
  return { state, doc, probe, load, watch, tick, show, listeners };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the file watch", () => {
  it("asks for one load when the file differs from the copy on screen", async () => {
    const t = setup();
    await t.tick(3);
    expect(t.load).not.toHaveBeenCalled();
    t.state.stamp = "ok:2:12";
    await t.tick(5);
    expect(t.load).toHaveBeenCalledTimes(1);
  });

  it("sees a change made before the first look", async () => {
    const t = setup();
    t.state.stamp = "ok:2:12";
    await t.tick();
    expect(t.load).toHaveBeenCalledTimes(1);
  });

  it("does not load again after a failed save until the file changes", async () => {
    const t = setup();
    await t.tick();
    // the save failed: the old stamp is kept with the error
    t.state.snapshot = snap({
      error: { code: "FileProblem", message: "m" },
    });
    t.state.stamp = "ok:5:99";
    await t.tick(5);
    expect(t.load).not.toHaveBeenCalled();
    t.state.stamp = "ok:6:99";
    await t.tick();
    expect(t.load).toHaveBeenCalledTimes(1);
  });

  it("loads once when a missing file comes back", async () => {
    const t = setup(snap({ error: { code: "FileProblem", message: "gone" } }));
    t.state.stamp = "gone";
    await t.tick(3);
    t.state.stamp = "ok:1:10";
    await t.tick(3);
    expect(t.load).toHaveBeenCalledTimes(1);
  });

  it("starts over with each snapshot", async () => {
    const t = setup();
    await t.tick();
    t.state.stamp = "ok:2:12";
    t.state.snapshot = snap({ fileStamp: "2:12" });
    await t.tick(3);
    expect(t.load).not.toHaveBeenCalled();
  });

  it("ignores the answer for a snapshot replaced meanwhile", async () => {
    const t = setup();
    t.probe.mockImplementationOnce(async () => {
      t.state.snapshot = snap({ fileStamp: "3:3" });
      return "ok:3:3";
    });
    t.state.stamp = "ok:3:3";
    await t.tick(3);
    expect(t.load).not.toHaveBeenCalled();
  });

  it("loads and looks at once when the page becomes visible", async () => {
    const t = setup();
    t.doc.visibilityState = "hidden";
    await t.show();
    expect(t.load).not.toHaveBeenCalled();
    t.doc.visibilityState = "visible";
    await t.show();
    expect(t.load).toHaveBeenCalledTimes(1);
    expect(t.probe).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a Google Sheet", snap({ backend: "google-sheets" })],
    ["no tracker", null],
  ])("does nothing for %s", async (_, s) => {
    const t = setup(s);
    await t.tick(3);
    await t.show();
    expect(t.probe).not.toHaveBeenCalled();
    expect(t.load).not.toHaveBeenCalled();
  });

  it("survives a failing look and stops when asked", async () => {
    const t = setup();
    t.probe.mockRejectedValueOnce(new Error("no database"));
    t.state.stamp = "ok:2:2";
    await t.tick(2);
    expect(t.load).toHaveBeenCalledTimes(1);
    t.watch.stop();
    t.probe.mockClear();
    await t.tick(3);
    expect(t.probe).not.toHaveBeenCalled();
    expect(t.listeners.size).toBe(0);
  });
});
