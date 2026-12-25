import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { watchFile } from "./file-watch";

/** A document stand-in that dispatches visibilitychange on a real EventTarget. */
function fakeDocument() {
  const target = new EventTarget();
  const doc = {
    visibilityState: "visible" as DocumentVisibilityState,
    addEventListener: (type: string, cb: () => void) =>
      target.addEventListener(type, cb),
    removeEventListener: (type: string, cb: () => void) =>
      target.removeEventListener(type, cb),
    change(state: DocumentVisibilityState) {
      doc.visibilityState = state;
      target.dispatchEvent(new Event("visibilitychange"));
    },
  };
  return doc;
}

describe("watchFile", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("checks every second while active", async () => {
    const check = vi.fn(async () => {});
    const stop = watchFile({
      check,
      active: () => true,
      document: fakeDocument() as unknown as Document,
    });
    await vi.advanceTimersByTimeAsync(999);
    expect(check).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(check).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_000);
    expect(check).toHaveBeenCalledTimes(3);
    stop();
  });

  it("does not check while inactive", async () => {
    const check = vi.fn(async () => {});
    const stop = watchFile({
      check,
      active: () => false,
      document: fakeDocument() as unknown as Document,
    });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(check).not.toHaveBeenCalled();
    stop();
  });

  it("never runs two checks at once", async () => {
    let finish: () => void = () => {};
    const check = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve;
        }),
    );
    const stop = watchFile({
      check,
      active: () => true,
      document: fakeDocument() as unknown as Document,
    });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(check).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(1_000);
    expect(check).toHaveBeenCalledTimes(2);
    stop();
  });

  it("ignores a failed check and keeps going", async () => {
    const check = vi.fn(async () => {
      throw new Error("no worker");
    });
    const stop = watchFile({
      check,
      active: () => true,
      document: fakeDocument() as unknown as Document,
    });
    await vi.advanceTimersByTimeAsync(2_000);
    expect(check).toHaveBeenCalledTimes(2);
    stop();
  });

  it("checks at once when the page becomes visible, and not when it is hidden", async () => {
    const check = vi.fn(async () => {});
    const doc = fakeDocument();
    const stop = watchFile({
      check,
      active: () => true,
      document: doc as unknown as Document,
      every: 60_000,
    });
    doc.change("hidden");
    await vi.advanceTimersByTimeAsync(0);
    expect(check).not.toHaveBeenCalled();
    doc.change("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(check).toHaveBeenCalledTimes(1);
    stop();
  });

  it("stops the timer and the listener when stopped", async () => {
    const check = vi.fn(async () => {});
    const doc = fakeDocument();
    const stop = watchFile({
      check,
      active: () => true,
      document: doc as unknown as Document,
    });
    stop();
    await vi.advanceTimersByTimeAsync(5_000);
    doc.change("visible");
    await vi.advanceTimersByTimeAsync(0);
    expect(check).not.toHaveBeenCalled();
  });
});
