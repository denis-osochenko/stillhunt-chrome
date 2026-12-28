import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COPY_SHOWN_MS, createCopier } from "./copier.svelte";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

const linkedin = { name: "LinkedIn", value: "https://linkedin.com/in/a" };
const email = { name: "Email", value: "a@b.c" };
const ok = () => vi.fn<(text: string) => Promise<void>>(async () => {});

describe("createCopier", () => {
  it("shows “LinkedIn copied” for 2000 ms, not 1999", async () => {
    const c = createCopier(ok());
    expect(c.text).toBe("");
    await c.copy(linkedin);
    expect(COPY_SHOWN_MS).toBe(2000);
    expect(c.text).toBe("LinkedIn copied");
    expect(c.outcome).toEqual({ name: "LinkedIn", ok: true });
    await vi.advanceTimersByTimeAsync(1999);
    expect(c.text).toBe("LinkedIn copied");
    await vi.advanceTimersByTimeAsync(1);
    expect(c.text).toBe("");
    expect(c.outcome).toBeNull();
  });

  it("shows “Couldn't copy LinkedIn” when write rejects", async () => {
    const c = createCopier(() => Promise.reject(new Error("denied")));
    await c.copy(linkedin);
    expect(c.text).toBe("Couldn't copy LinkedIn");
    expect(c.outcome).toEqual({ name: "LinkedIn", ok: false });
  });

  it("a second copy replaces the first and restarts the time", async () => {
    const c = createCopier(ok());
    await c.copy(linkedin);
    await vi.advanceTimersByTimeAsync(1500);
    await c.copy(email);
    expect(c.text).toBe("Email copied");
    await vi.advanceTimersByTimeAsync(1999);
    expect(c.text).toBe("Email copied");
    await vi.advanceTimersByTimeAsync(1);
    expect(c.text).toBe("");
  });

  it("drops a first answer that arrives after the second", async () => {
    let fail: (e: Error) => void = () => {};
    const write = vi
      .fn<(t: string) => Promise<void>>()
      .mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)))
      .mockResolvedValue(undefined);
    const c = createCopier(write);
    const first = c.copy(linkedin);
    await c.copy(email);
    fail(new Error("late"));
    await first;
    expect(c.text).toBe("Email copied");
  });

  it("passes the exact value to write", () => {
    const write = ok();
    void createCopier(write).copy({ name: "N", value: ' "名前" <x> 🙂 ' });
    // Called at once, inside the click that asked for it.
    expect(write).toHaveBeenCalledExactlyOnceWith(' "名前" <x> 🙂 ');
  });

  it("stop clears the timer and drops a late answer", async () => {
    const c = createCopier(ok());
    await c.copy(linkedin);
    const late = c.copy(email);
    c.stop();
    await late;
    expect(vi.getTimerCount()).toBe(0);
  });
});
