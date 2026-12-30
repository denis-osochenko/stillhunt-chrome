import { afterEach, describe, expect, it, vi } from "vitest";
import { fakeFiles } from "@@/test/helpers/services";
import { createFileAccess } from "./access.svelte";

describe("createFileAccess", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("reads the file again once it is allowed", async () => {
    const rpc = vi.fn(async () => ({}));
    const ask = vi.fn(async () => true);
    const a = createFileAccess({
      files: fakeFiles({ ask }),
      rpc: rpc as never,
    });
    await a.allow("f");
    expect(ask).toHaveBeenCalledWith("f");
    expect(rpc).toHaveBeenCalledWith("tracker.load", undefined);
  });

  it("does nothing more after a refusal or a failure", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const rpc = vi.fn();
    const ask = vi.fn(async () => false);
    const a = createFileAccess({
      files: fakeFiles({ ask }),
      rpc: rpc as never,
    });
    await a.allow("f");
    ask.mockRejectedValueOnce(new Error("x"));
    await a.allow("f");
    expect(ask).toHaveBeenCalledTimes(2);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("says a question is on screen only while it takes a moment; one at a time", async () => {
    vi.useFakeTimers();
    let answer: (v: boolean) => void = () => {};
    const ask = vi.fn(() => new Promise<boolean>((r) => (answer = r)));
    const a = createFileAccess({
      files: fakeFiles({ ask }),
      rpc: vi.fn() as never,
    });
    const done = a.allow("f");
    expect(a.question).toBe(false);
    vi.advanceTimersByTime(300);
    expect(a.question).toBe(true);
    await a.allow("f");
    expect(ask).toHaveBeenCalledTimes(1);
    answer(false);
    await done;
    expect(a.question).toBe(false);
  });
});
