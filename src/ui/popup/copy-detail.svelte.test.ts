// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDetailCopy,
  OUTCOME_MS,
  outcomeText,
} from "./copy-detail.svelte";

const email = { name: "Email", value: "alex@x.test" };
const phone = { name: "Phone", value: "+48 555 010 199" };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createDetailCopy", () => {
  it("shows the outcome for 2 seconds", async () => {
    const copy = vi.fn(async () => {});
    const c = createDetailCopy(copy);
    expect(c.outcome).toBeNull();
    await c.run(email);
    expect(copy).toHaveBeenCalledWith("alex@x.test");
    expect(c.outcome).toEqual({ name: "Email", ok: true });
    expect(OUTCOME_MS).toBe(2000);
    vi.advanceTimersByTime(1999);
    expect(c.outcome).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(c.outcome).toBeNull();
  });

  it("calls copy at once, inside the click", () => {
    const copy = vi.fn(async () => {});
    void createDetailCopy(copy).run(email);
    expect(copy).toHaveBeenCalled();
  });

  it("a second copy replaces the outcome and restarts the 2 seconds", async () => {
    const c = createDetailCopy(async () => {});
    await c.run(email);
    vi.advanceTimersByTime(1500);
    await c.run(phone);
    expect(c.outcome).toEqual({ name: "Phone", ok: true });
    vi.advanceTimersByTime(1999);
    expect(c.outcome).toEqual({ name: "Phone", ok: true });
    vi.advanceTimersByTime(1);
    expect(c.outcome).toBeNull();
  });

  it("a slow first copy settling after the second changes nothing", async () => {
    let fail: (e: Error) => void = () => {};
    const copy = vi
      .fn<(text: string) => Promise<void>>()
      .mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
      .mockResolvedValue();
    const c = createDetailCopy(copy);
    const first = c.run(email);
    await c.run(phone);
    vi.advanceTimersByTime(1000);
    fail(new Error("late"));
    await first;
    expect(c.outcome).toEqual({ name: "Phone", ok: true });
    vi.advanceTimersByTime(1000);
    expect(c.outcome).toBeNull();
  });

  it("a rejecting and a throwing copy fail", async () => {
    for (const copy of [
      () => Promise.reject(new Error("denied")),
      (): Promise<void> => {
        throw new TypeError("no clipboard");
      },
    ]) {
      const c = createDetailCopy(copy);
      await c.run(email);
      expect(c.outcome).toEqual({ name: "Email", ok: false });
    }
  });

  it("after destroy nothing shows and no timer is left", async () => {
    const c = createDetailCopy(async () => {});
    await c.run(email);
    const pending = c.run(phone);
    c.destroy();
    await pending;
    expect(vi.getTimerCount()).toBe(0);
    expect(c.outcome).toEqual({ name: "Email", ok: true });
  });

  it("words the outcome", () => {
    expect(outcomeText({ name: "LinkedIn", ok: true })).toBe("LinkedIn copied");
    expect(outcomeText({ name: "LinkedIn", ok: false })).toBe(
      "Couldn't copy LinkedIn",
    );
  });
});
