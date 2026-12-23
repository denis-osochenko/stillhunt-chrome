// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WATCH_MS, watchExcel } from "./excel-tracker";

describe("watchExcel", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("reads the file every 2 s while an Excel tracker is open and the page is visible", async () => {
    const read = vi.fn(async () => null);
    const stop = watchExcel(() => true, read);
    await vi.advanceTimersByTimeAsync(WATCH_MS * 3);
    expect(read).toHaveBeenCalledTimes(3);
    stop();
    await vi.advanceTimersByTimeAsync(WATCH_MS * 3);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("does not read when no Excel tracker is open", async () => {
    const read = vi.fn(async () => null);
    const stop = watchExcel(() => false, read);
    await vi.advanceTimersByTimeAsync(WATCH_MS * 2);
    expect(read).not.toHaveBeenCalled();
    stop();
  });

  it("does not read while the page is hidden", async () => {
    const read = vi.fn(async () => null);
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    const stop = watchExcel(() => true, read);
    await vi.advanceTimersByTimeAsync(WATCH_MS * 2);
    expect(read).not.toHaveBeenCalled();
    visibility.mockReturnValue("visible");
    await vi.advanceTimersByTimeAsync(WATCH_MS);
    expect(read).toHaveBeenCalledTimes(1);
    stop();
  });

  it("does not start a read while the last one is still running, and survives a failed read", async () => {
    let finish: () => void = () => {};
    const read = vi
      .fn<() => Promise<unknown>>()
      .mockImplementationOnce(
        () => new Promise<unknown>((resolve) => (finish = () => resolve(null))),
      )
      .mockResolvedValue(null);
    const stop = watchExcel(() => true, read);
    await vi.advanceTimersByTimeAsync(WATCH_MS * 2);
    expect(read).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(WATCH_MS);
    expect(read).toHaveBeenCalledTimes(2);
    stop();
  });

  it("keeps watching after a read fails", async () => {
    const read = vi
      .fn<() => Promise<unknown>>()
      .mockRejectedValueOnce(new Error("gone"))
      .mockResolvedValue(null);
    const stop = watchExcel(() => true, read);
    await vi.advanceTimersByTimeAsync(WATCH_MS * 2);
    expect(read).toHaveBeenCalledTimes(2);
    stop();
  });
});
