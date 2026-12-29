import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { watchFile } from "./file-watch";

const snap = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot => ({
  backend: "excel",
  source: { id: "f1", name: "Jobs.xlsx" },
  schema: null,
  rows: [],
  unknownLabels: [],
  readOnly: false,
  loadedAt: 1,
  stale: false,
  pendingWrites: 0,
  fileStamp: "1:1",
  ...over,
});

function setup(first: TrackerSnapshot | null = snap()) {
  const s = { now: first, seen: "1:1" };
  const load = vi.fn(async () => {});
  const doc = Object.assign(new EventTarget(), {
    visibilityState: "visible",
  }) as unknown as Document;
  const probe = vi.fn(async () => s.seen);
  const stop = watchFile({
    files: { probe },
    snapshot: () => s.now,
    load,
    document: doc,
  });
  return { s, load, probe, doc, stop };
}

const seconds = (n: number) => vi.advanceTimersByTimeAsync(n * 1000);

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("watchFile", () => {
  it("asks for a new copy within a second of a change, then rests", async () => {
    const t = setup();
    await seconds(3);
    expect(t.load).not.toHaveBeenCalled();
    t.s.seen = "2:5";
    t.load.mockImplementation(async () => {
      t.s.now = snap({ fileStamp: "2:5" });
    });
    await seconds(1);
    expect(t.load).toHaveBeenCalledTimes(1);
    await seconds(5);
    expect(t.load).toHaveBeenCalledTimes(1);
    t.stop();
  });

  it("asks again when the load that ran had read the file before the change, but not forever", async () => {
    const t = setup();
    t.s.seen = "2:5";
    await seconds(10);
    expect(t.load).toHaveBeenCalledTimes(3);
    t.stop();
  });

  it("asks once for a broken file, and again when it changes", async () => {
    const t = setup(
      snap({ error: { code: "FileProblem", message: "x" }, readOnly: true }),
    );
    await seconds(5);
    expect(t.load).toHaveBeenCalledTimes(1);
    t.s.seen = "9:9";
    await seconds(5);
    expect(t.load).toHaveBeenCalledTimes(2);
    t.stop();
  });

  it("asks now and then while the file is a problem: closing Excel does not change it", async () => {
    const t = setup(
      snap({ error: { code: "FileProblem", message: "x" }, readOnly: true }),
    );
    await seconds(8);
    expect(t.load).toHaveBeenCalledTimes(2);
    t.load.mockImplementation(async () => {
      t.s.now = snap();
    });
    await seconds(5);
    expect(t.load).toHaveBeenCalledTimes(3);
    await seconds(20);
    expect(t.load).toHaveBeenCalledTimes(3);
    t.stop();
  });

  it("notices lost access, a deleted file and their return", async () => {
    const t = setup();
    t.s.seen = "no-access";
    t.load.mockImplementation(async () => {
      t.s.now = snap({ error: { code: "FileAccess", message: "" } });
    });
    await seconds(4);
    expect(t.load).toHaveBeenCalledTimes(1);
    t.s.seen = "1:1";
    t.load.mockImplementation(async () => {
      t.s.now = snap();
    });
    await seconds(4);
    expect(t.load).toHaveBeenCalledTimes(2);
    t.s.seen = "gone";
    t.load.mockImplementation(async () => {
      t.s.now = snap({ error: { code: "FileProblem", message: "" } });
    });
    await seconds(4);
    expect(t.load).toHaveBeenCalledTimes(3);
    t.stop();
  });

  it("asks when the page becomes visible", async () => {
    const t = setup();
    t.doc.dispatchEvent(new Event("visibilitychange"));
    expect(t.load).toHaveBeenCalledTimes(1);
    t.stop();
    t.doc.dispatchEvent(new Event("visibilitychange"));
    expect(t.load).toHaveBeenCalledTimes(1);
  });

  it("leaves a Google Sheets tracker and an empty page alone", async () => {
    for (const s of [snap({ backend: "google-sheets" }), null]) {
      const t = setup(s);
      await seconds(3);
      t.doc.dispatchEvent(new Event("visibilitychange"));
      expect(t.probe).not.toHaveBeenCalled();
      expect(t.load).not.toHaveBeenCalled();
      t.stop();
    }
  });

  it("stops", async () => {
    const t = setup();
    t.stop();
    t.s.seen = "2:5";
    await seconds(3);
    expect(t.probe).not.toHaveBeenCalled();
  });
});
