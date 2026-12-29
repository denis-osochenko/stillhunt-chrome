import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDetailCopy } from "./copy-detail.svelte";

const linkedin = { name: "LinkedIn", value: "https://l.test/in/a  b" };
const email = { name: "Email", value: "a@x.test" };

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** A clipboard whose writes settle only when the test says so. */
function manual() {
  const writes: { ok: () => void; fail: () => void }[] = [];
  const copy = vi.fn<(text: string) => Promise<void>>(
    () =>
      new Promise<void>((resolve, reject) => {
        writes.push({ ok: resolve, fail: () => reject(new Error("no")) });
      }),
  );
  return { copy, writes };
}
const settle = () => vi.advanceTimersByTimeAsync(0);

describe("createDetailCopy", () => {
  it("starts with no outcome", () => {
    expect(createDetailCopy(async () => {}).outcome).toBeNull();
  });

  it("writes the value unchanged, at the click, and reports it for 2 seconds", async () => {
    const copy = vi.fn(async () => {});
    const c = createDetailCopy(copy);
    const done = c.copy(linkedin);
    expect(copy).toHaveBeenCalledWith("https://l.test/in/a  b");
    await done;
    expect(c.outcome).toEqual({
      name: "LinkedIn",
      ok: true,
      text: "LinkedIn copied",
    });
    await vi.advanceTimersByTimeAsync(1999);
    expect(c.outcome).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(c.outcome).toBeNull();
  });

  it.each([
    ["a rejected write", () => Promise.reject(new Error("denied"))],
    [
      "a synchronous throw",
      (): Promise<void> => {
        throw new TypeError("no clipboard");
      },
    ],
  ])("%s counts as failed", async (_, copy) => {
    const c = createDetailCopy(copy);
    await c.copy(linkedin);
    expect(c.outcome).toEqual({
      name: "LinkedIn",
      ok: false,
      text: "Couldn't copy LinkedIn",
    });
    await vi.advanceTimersByTimeAsync(2000);
    expect(c.outcome).toBeNull();
  });

  it("counts the 2 seconds from the moment the outcome shows", async () => {
    const { copy, writes } = manual();
    const c = createDetailCopy(copy);
    void c.copy(linkedin);
    await vi.advanceTimersByTimeAsync(5000);
    expect(c.outcome).toBeNull();
    writes[0]?.ok();
    await settle();
    await vi.advanceTimersByTimeAsync(1999);
    expect(c.outcome).not.toBeNull();
  });

  it("the next copy replaces the outcome and restarts the 2 seconds", async () => {
    const c = createDetailCopy(async () => {});
    await c.copy(linkedin);
    await vi.advanceTimersByTimeAsync(1500);
    await c.copy(email);
    expect(c.outcome?.text).toBe("Email copied");
    await vi.advanceTimersByTimeAsync(1999);
    expect(c.outcome?.text).toBe("Email copied");
    await vi.advanceTimersByTimeAsync(1);
    expect(c.outcome).toBeNull();
  });

  it("a later click owns the outcome even when an earlier write settles after it", async () => {
    const { copy, writes } = manual();
    const c = createDetailCopy(copy);
    void c.copy(linkedin);
    void c.copy(email);
    writes[1]?.ok();
    await settle();
    writes[0]?.fail();
    await settle();
    expect(c.outcome?.text).toBe("Email copied");
  });

  it("an earlier write that settles first says nothing", async () => {
    const { copy, writes } = manual();
    const c = createDetailCopy(copy);
    void c.copy(linkedin);
    void c.copy(email);
    writes[0]?.ok();
    await settle();
    expect(c.outcome).toBeNull();
  });

  it("destroy drops the timer and any write still under way", async () => {
    const { copy, writes } = manual();
    const c = createDetailCopy(copy);
    void c.copy(linkedin);
    c.destroy();
    writes[0]?.ok();
    await settle();
    expect(c.outcome).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
