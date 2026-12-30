// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POLL_MS, watchTrackerFile } from "./watch";

describe("watchTrackerFile", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("asks the worker about a file every second, one question at a time", async () => {
    let answer: () => void = () => {};
    const rpc = vi.fn(() => new Promise<void>((r) => (answer = r)));
    const stop = watchTrackerFile(rpc as never, () => true);
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(rpc).toHaveBeenCalledWith("tracker.poll", undefined);
    await vi.advanceTimersByTimeAsync(3 * POLL_MS);
    expect(rpc).toHaveBeenCalledTimes(1);
    answer();
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(rpc).toHaveBeenCalledTimes(2);
    answer();
    stop();
    await vi.advanceTimersByTimeAsync(5 * POLL_MS);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("goes on after a failed question", async () => {
    const rpc = vi.fn(async () => {
      throw new Error("x");
    });
    const stop = watchTrackerFile(rpc as never, () => true);
    await vi.advanceTimersByTimeAsync(3 * POLL_MS);
    expect(rpc).toHaveBeenCalledTimes(3);
    stop();
  });

  it("leaves a Google Sheet alone, also when the page comes back", async () => {
    const rpc = vi.fn(async () => {});
    const stop = watchTrackerFile(rpc as never, () => false);
    await vi.advanceTimersByTimeAsync(3 * POLL_MS);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(rpc).not.toHaveBeenCalled();
    stop();
  });

  it("reads the file when the page is visible again", () => {
    const rpc = vi.fn(async () => {});
    const stop = watchTrackerFile(rpc as never, () => true);
    document.dispatchEvent(new Event("visibilitychange"));
    expect(rpc).toHaveBeenCalledWith("tracker.load", undefined);
    stop();
    document.dispatchEvent(new Event("visibilitychange"));
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
