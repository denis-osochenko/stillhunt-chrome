import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCopier } from "./copy-details.svelte";

const linkedin = { name: "LinkedIn", value: "  https://x.test/me " };
const github = { name: "GitHub", value: "gh" };

/** A clipboard whose writes finish when the test says so. */
function held() {
  const writes: { ok: () => void; fail: () => void }[] = [];
  const copy = vi.fn(
    () =>
      new Promise<void>((ok, fail) => {
        writes.push({ ok: () => ok(), fail: () => fail(new Error("no")) });
      }),
  );
  return { copy, writes };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createCopier", () => {
  it("is quiet before a copy", () => {
    const c = createCopier(vi.fn(async () => {}));
    expect(c.outcome).toBeNull();
    expect(c.text).toBe("");
  });

  it("copies exactly the value, at the call", () => {
    const copy = vi.fn(async () => {});
    void createCopier(copy).copy(linkedin);
    expect(copy).toHaveBeenCalledWith("  https://x.test/me ");
  });

  it("says the copy for 2000 ms", async () => {
    const c = createCopier(async () => {});
    await c.copy(linkedin);
    expect(c.outcome).toEqual({ name: "LinkedIn", ok: true });
    expect(c.text).toBe("LinkedIn copied");
    vi.advanceTimersByTime(1999);
    expect(c.text).toBe("LinkedIn copied");
    vi.advanceTimersByTime(1);
    expect(c.outcome).toBeNull();
    expect(c.text).toBe("");
  });

  it.each([
    ["a rejected write", () => Promise.reject(new Error("denied"))],
    [
      "a throwing write",
      () => {
        throw new TypeError("no clipboard");
      },
    ],
  ])("says that %s failed", async (_, copy) => {
    const c = createCopier(copy);
    await c.copy(linkedin);
    expect(c.outcome).toEqual({ name: "LinkedIn", ok: false });
    expect(c.text).toBe("Couldn't copy LinkedIn");
    vi.advanceTimersByTime(2000);
    expect(c.text).toBe("");
  });

  it("another copy replaces the outcome and restarts the time", async () => {
    const c = createCopier(async () => {});
    await c.copy(linkedin);
    vi.advanceTimersByTime(1500);
    await c.copy(github);
    expect(c.text).toBe("GitHub copied");
    vi.advanceTimersByTime(1999);
    expect(c.text).toBe("GitHub copied");
    vi.advanceTimersByTime(1);
    expect(c.text).toBe("");
  });

  it("an earlier click that finishes later never replaces a later one", async () => {
    const { copy, writes } = held();
    const c = createCopier(copy);
    const first = c.copy(linkedin);
    const second = c.copy(github);
    writes[1]?.ok();
    await second;
    writes[0]?.fail();
    await first;
    expect(c.text).toBe("GitHub copied");
    vi.advanceTimersByTime(2000);
    expect(c.text).toBe("");
  });

  it("nor after the later outcome has ended", async () => {
    const { copy, writes } = held();
    const c = createCopier(copy);
    const first = c.copy(linkedin);
    const second = c.copy(github);
    writes[1]?.ok();
    await second;
    vi.advanceTimersByTime(2000);
    writes[0]?.ok();
    await first;
    expect(c.outcome).toBeNull();
  });

  it("clicks that finish in order each show", async () => {
    const { copy, writes } = held();
    const c = createCopier(copy);
    const first = c.copy(linkedin);
    const second = c.copy(github);
    writes[0]?.ok();
    await first;
    expect(c.text).toBe("LinkedIn copied");
    writes[1]?.ok();
    await second;
    expect(c.text).toBe("GitHub copied");
  });

  it("destroy leaves no timer, and a late write shows nothing", async () => {
    const { copy, writes } = held();
    const c = createCopier(copy);
    const first = c.copy(linkedin);
    writes[0]?.ok();
    await first;
    const late = c.copy(github);
    c.destroy();
    writes[1]?.ok();
    await late;
    expect(vi.getTimerCount()).toBe(0);
    expect(c.text).not.toBe("GitHub copied");
  });
});
