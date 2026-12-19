import { afterEach, describe, expect, it, vi } from "vitest";
import { until } from "./until";

afterEach(() => {
  vi.restoreAllMocks();
});

describe("until", () => {
  it("resolves with the callback's value once it stops throwing", async () => {
    let calls = 0;
    const cb = () => {
      calls += 1;
      if (calls < 3) throw new Error("not yet");
      return "ok";
    };
    const result = await until(cb);
    expect(result).toBe("ok");
    expect(calls).toBe(3);
  });

  it("polls every millisecond, not every 50 ms", async () => {
    const waitFor = vi.spyOn(vi, "waitFor");
    const cb = () => "ok";
    await until(cb);
    expect(waitFor).toHaveBeenCalledWith(cb, { interval: 1 });
  });

  it("takes the caller's interval and timeout", async () => {
    const waitFor = vi.spyOn(vi, "waitFor");
    const cb = () => "ok";
    await until(cb, { interval: 30, timeout: 200 });
    expect(waitFor).toHaveBeenCalledWith(cb, { interval: 30, timeout: 200 });
  });

  it("rejects with the last error after the timeout", async () => {
    await expect(
      until(
        () => {
          throw new Error("never");
        },
        { timeout: 20 },
      ),
    ).rejects.toThrow("never");
  });
});
