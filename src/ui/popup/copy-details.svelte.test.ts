// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCopier, OUTCOME_MS } from "./copy-details.svelte";

const GIT = { name: "GitHub", value: "gh" };
const MAIL = { name: "Email", value: "a@b.test" };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createCopier", () => {
  it("copies the value as it is and says so for two seconds", async () => {
    const copy = vi.fn(async () => {});
    const c = createCopier(copy);
    await c.run(GIT);
    expect(copy).toHaveBeenCalledWith("gh");
    expect(c.message).toBe("GitHub copied");
    vi.advanceTimersByTime(OUTCOME_MS - 1);
    expect(c.outcome).toEqual({ name: "GitHub", ok: true });
    vi.advanceTimersByTime(1);
    expect([c.outcome, c.message]).toEqual([null, ""]);
  });

  it("the next copy replaces the outcome and restarts the two seconds", async () => {
    const c = createCopier(async () => {});
    await c.run(GIT);
    vi.advanceTimersByTime(1500);
    await c.run(MAIL);
    vi.advanceTimersByTime(1500);
    expect(c.message).toBe("Email copied");
    vi.advanceTimersByTime(500);
    expect(c.message).toBe("");
  });

  it("a refusal is an outcome too, also one that throws before the promise", async () => {
    const c = createCopier(() => Promise.reject(new Error("no")));
    await c.run(GIT);
    expect(c.message).toBe("Couldn't copy GitHub");
    const d = createCopier(() => {
      throw new TypeError("no clipboard");
    });
    await d.run(GIT);
    expect(d.outcome?.ok).toBe(false);
  });

  it("the last click wins, whichever copy ends first; nothing shows after destroy", async () => {
    const ends: (() => void)[] = [];
    const c = createCopier(() => new Promise((r) => ends.push(r)));
    const first = c.run(GIT);
    const second = c.run(MAIL);
    ends[1]?.();
    await second;
    ends[0]?.();
    await first;
    expect(c.message).toBe("Email copied");
    vi.advanceTimersByTime(OUTCOME_MS);
    const third = c.run(GIT);
    c.destroy();
    ends[2]?.();
    await third;
    expect(c.outcome).toBeNull();
  });
});
