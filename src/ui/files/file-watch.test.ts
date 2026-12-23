// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { callRpc } from "@/service/contract/tracker-rpc";
import { CHECK_MS, watchTrackerFile } from "./file-watch";

const visibility = (state: DocumentVisibilityState) =>
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);

describe("watchTrackerFile", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("checks the file each second while the page shows, until stopped", async () => {
    const rpc = vi.fn(async () => false);
    visibility("visible");
    const stop = watchTrackerFile(rpc as unknown as typeof callRpc);
    await vi.advanceTimersByTimeAsync(2 * CHECK_MS);
    expect(rpc.mock.calls).toEqual([
      ["tracker.check", undefined],
      ["tracker.check", undefined],
    ]);
    visibility("hidden");
    await vi.advanceTimersByTimeAsync(5 * CHECK_MS);
    expect(rpc).toHaveBeenCalledTimes(2);
    stop();
    visibility("visible");
    await vi.advanceTimersByTimeAsync(5 * CHECK_MS);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("reads again when the page becomes visible, and survives a failure", async () => {
    const rpc = vi.fn(async () => {
      throw new Error("worker asleep");
    });
    visibility("visible");
    const stop = watchTrackerFile(rpc as unknown as typeof callRpc);
    document.dispatchEvent(new Event("visibilitychange"));
    await vi.advanceTimersByTimeAsync(CHECK_MS);
    expect(rpc.mock.calls[0]).toEqual(["tracker.load", undefined]);
    expect(rpc.mock.calls[1]).toEqual(["tracker.check", undefined]);
    stop();
  });
});
