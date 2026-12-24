import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "./contract/snapshot";
import type { BackendHandle } from "./types";
import { createCheck } from "./watch";

function setup(opts: { immediate?: boolean; stamp?: string } = {}) {
  const probe = vi.fn(async () => opts.stamp ?? "2:10");
  const handle = {
    backend: { probe },
    source: { id: "a", name: "a.xlsx" },
    ...(opts.immediate === false ? {} : { immediate: true }),
  } as unknown as BackendHandle;
  const snapshot = {
    source: { id: "a", name: "a.xlsx" },
    fileStamp: "2:10",
  } as TrackerSnapshot;
  const loadNow = vi.fn(async () => {});
  let chain: Promise<unknown> = Promise.resolve();
  const check = createCheck({
    serial: (fn) => {
      const run = chain.then(fn);
      chain = run.catch(() => undefined);
      return run;
    },
    handle: async () => handle,
    snapshot: async () => snapshot,
    loadNow,
  });
  return { check, loadNow, probe, snapshot, handle };
}

describe("createCheck", () => {
  it("loads only when the stamp differs from the stored one", async () => {
    const { check, loadNow, snapshot } = setup();
    await check();
    expect(loadNow).not.toHaveBeenCalled();
    snapshot.fileStamp = "1:10";
    await check();
    expect(loadNow).toHaveBeenCalledTimes(1);
  });

  it("loads when the stored copy is of another file", async () => {
    const { check, loadNow, snapshot } = setup();
    snapshot.source = { id: "b", name: "a.xlsx" };
    await check();
    expect(loadNow).toHaveBeenCalledTimes(1);
  });

  it("does nothing for a tracker that is not immediate", async () => {
    const { check, probe } = setup({ immediate: false });
    await check();
    expect(probe).not.toHaveBeenCalled();
  });

  it("shares a waiting check and survives a failed one", async () => {
    const { check, probe } = setup();
    probe.mockRejectedValueOnce(new Error("boom"));
    const first = check();
    expect(check()).toBe(first);
    await expect(first).rejects.toThrow("boom");
    await check();
    expect(probe).toHaveBeenCalledTimes(2);
  });
});
