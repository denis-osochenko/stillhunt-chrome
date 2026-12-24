// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { CHECK_MS, watchFile } from "./watch";

let backend: "excel" | "google-sheets" = "excel";
const snapshot = () => ({ backend }) as TrackerSnapshot;

function show(state: "visible" | "hidden") {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
  document.dispatchEvent(new Event("visibilitychange"));
}

describe("watchFile", () => {
  let stop: () => void = () => {};
  beforeEach(() => {
    vi.useFakeTimers();
    backend = "excel";
  });
  afterEach(() => {
    stop();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("looks at the file often enough for a change to show within 2 s", async () => {
    expect(CHECK_MS * 2).toBeLessThanOrEqual(2000);
    const rpc = vi.fn(async () => undefined);
    stop = watchFile({ rpc: rpc as never, snapshot });
    expect(rpc).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(3 * CHECK_MS);
    expect(rpc.mock.calls).toEqual(Array(3).fill(["tracker.check", undefined]));
    stop();
    await vi.advanceTimersByTimeAsync(3 * CHECK_MS);
    expect(rpc).toHaveBeenCalledTimes(3);
  });

  it("waits for a slow answer, and goes on after a failed one", async () => {
    let settle!: () => void;
    const rpc = vi.fn(
      () => new Promise<void>((_, reject) => (settle = () => reject())),
    );
    stop = watchFile({ rpc: rpc as never, snapshot });
    await vi.advanceTimersByTimeAsync(5 * CHECK_MS);
    expect(rpc).toHaveBeenCalledTimes(1);
    settle();
    await vi.advanceTimersByTimeAsync(CHECK_MS);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("re-reads the file when the page is shown again", () => {
    const rpc = vi.fn(async () => undefined);
    stop = watchFile({ rpc: rpc as never, snapshot });
    show("hidden");
    expect(rpc).not.toHaveBeenCalled();
    show("visible");
    expect(rpc.mock.calls).toEqual([["tracker.refresh", undefined]]);
    stop();
    show("visible");
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it("asks nothing for a Google sheet, and starts once the tracker is a file", async () => {
    backend = "google-sheets";
    const rpc = vi.fn(async () => undefined);
    stop = watchFile({ rpc: rpc as never, snapshot });
    await vi.advanceTimersByTimeAsync(3 * CHECK_MS);
    show("visible");
    expect(rpc).not.toHaveBeenCalled();
    backend = "excel";
    await vi.advanceTimersByTimeAsync(CHECK_MS);
    expect(rpc).toHaveBeenCalledTimes(1);
  });
});
