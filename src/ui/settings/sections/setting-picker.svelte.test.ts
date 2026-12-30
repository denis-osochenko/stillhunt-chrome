// @vitest-environment happy-dom
import { flushSync } from "svelte";
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { createSettingPicker, withCurrent } from "./setting-picker.svelte";

function snap(
  settings: { staleDays?: string } = {},
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "T", id: "s1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [],
      categories: [],
      settings,
    },
    rows: [],
    unknownLabels: [],
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    readOnly: false,
    ...over,
  };
}

describe("withCurrent", () => {
  it("keeps the choices when n is one of them", () => {
    expect(withCurrent([7, 14], 14)).toEqual([7, 14]);
  });
  it("adds n in order otherwise", () => {
    expect(withCurrent([7, 14, 30], 10)).toEqual([7, 10, 14, 30]);
  });
});

describe("createSettingPicker", () => {
  it("“Not saved yet” goes once nothing waits, not before", async () => {
    const rpc = vi.fn(async () => ({
      status: "queued",
      error: { code: "Offline", message: "x" },
    }));
    const t = make(rpc);
    await t.picker.save("staleDays", "7");
    t.set(snap({}, { loadedAt: 2 })); // from before the save
    expect(t.picker.message).toMatch(/^Not saved yet/);
    t.set(snap({}, { pendingWrites: 1 }));
    expect(t.picker.message).toMatch(/^Not saved yet/);
    t.set(snap({ staleDays: "7" }));
    expect(t.picker.message).toBe("");
    t.stop();
  });

  function make(rpc: unknown) {
    let current = $state(snap());
    let picker!: ReturnType<typeof createSettingPicker>;
    const stop = $effect.root(() => {
      picker = createSettingPicker({
        rpc: rpc as never,
        snapshot: () => current,
        keys: ["staleDays"],
      });
    });
    return {
      picker,
      set: (s: TrackerSnapshot) => {
        current = s;
        flushSync();
      },
      stop,
    };
  }

  it("holds a pick while the save is in flight, across an equal snapshot", async () => {
    let finish!: (v: unknown) => void;
    const rpc = vi.fn(() => new Promise((r) => (finish = r)));
    const t = make(rpc);
    const p = t.picker.save("staleDays", "30");
    expect(t.picker.picked.staleDays).toBe("30");
    expect(t.picker.busy).toBe(true);
    t.set(snap());
    expect(t.picker.picked.staleDays).toBe("30");
    finish({ status: "done", result: null });
    await p;
    expect(t.picker.picked.staleDays).toBe("30");
    t.set(snap({ staleDays: "30" }, { loadedAt: 2 }));
    expect(t.picker.picked.staleDays).toBeUndefined();
    t.stop();
  });

  it("a stored value, loadedAt or source change clears the pick", async () => {
    const rpc = vi.fn(async () => ({ status: "queued" }));
    const t = make(rpc);
    await t.picker.save("staleDays", "30");
    t.set(snap({ staleDays: "7" }));
    expect(t.picker.picked.staleDays).toBeUndefined();
    await t.picker.save("staleDays", "30");
    t.set(snap({ staleDays: "7" }, { source: { name: "T", id: "s2" } }));
    expect(t.picker.picked.staleDays).toBeUndefined();
    t.stop();
  });

  it("a failed save drops the pick and shows the message", async () => {
    const rpc = vi.fn(async () => ({
      status: "failed",
      error: { code: "ReadOnly", message: "view-only" },
    }));
    const t = make(rpc);
    await t.picker.save("staleDays", "30");
    expect(t.picker.picked.staleDays).toBeUndefined();
    expect(t.picker.message).toContain("view-only");
    expect(t.picker.busy).toBe(false);
    t.stop();
  });

  it("a thrown rpc drops the pick and shows the message", async () => {
    const t = make(
      vi.fn(async () => {
        throw new Error("boom");
      }),
    );
    await t.picker.save("staleDays", "30");
    expect(t.picker.picked.staleDays).toBeUndefined();
    expect(t.picker.message).not.toBe("");
    t.stop();
  });

  it("ignores a save while busy", async () => {
    const rpc = vi.fn(() => new Promise(() => {}));
    const t = make(rpc);
    void t.picker.save("staleDays", "30");
    await t.picker.save("staleDays", "60");
    expect(rpc).toHaveBeenCalledTimes(1);
    t.stop();
  });
});
