import { describe, expect, it } from "vitest";
import { until } from "./until";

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
    let calls = 0;
    const cb = () => {
      calls += 1;
      if (calls < 3) throw new Error("not yet");
      return "ok";
    };
    const start = performance.now();
    await until(cb);
    const elapsed = performance.now() - start;
    expect(elapsed).toBeLessThan(40);
  });

  it("takes the caller's interval", async () => {
    let calls = 0;
    const cb = () => {
      calls += 1;
      if (calls < 2) throw new Error("not yet");
      return "ok";
    };
    const start = performance.now();
    await until(cb, { interval: 30 });
    const elapsed = performance.now() - start;
    expect(elapsed).toBeGreaterThanOrEqual(25);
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
