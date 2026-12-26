// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { COPY_OUTCOME_MS, copyWords, createCopyOutcome } from "./copy.svelte";

const stubClipboard = (writeText: (text: string) => Promise<void>) =>
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });

describe("copyWords", () => {
  it("names the outcome in words", () => {
    expect(copyWords({ name: "LinkedIn", ok: true })).toBe("LinkedIn copied");
    expect(copyWords({ name: "LinkedIn", ok: false })).toBe(
      "Couldn't copy LinkedIn",
    );
  });
});

describe("createCopyOutcome", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, "clipboard");
  });

  it("writes the value and shows the copy for 2 seconds", async () => {
    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);
    const c = createCopyOutcome();
    await c.copy({ name: "Phone", value: "+48 555 010 199" });
    expect(writeText).toHaveBeenCalledWith("+48 555 010 199");
    expect(c.outcome).toEqual({ name: "Phone", ok: true });
    await vi.advanceTimersByTimeAsync(COPY_OUTCOME_MS - 1);
    expect(c.outcome).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(c.outcome).toBeNull();
  });

  it("shows a refused write as a failure", async () => {
    stubClipboard(async () => {
      throw new Error("denied");
    });
    const c = createCopyOutcome();
    await c.copy({ name: "LinkedIn", value: "https://x.test" });
    expect(c.outcome).toEqual({ name: "LinkedIn", ok: false });
  });

  it("shows a failure when the page has no clipboard", async () => {
    Object.defineProperty(navigator, "clipboard", {
      value: {},
      configurable: true,
    });
    const c = createCopyOutcome();
    await c.copy({ name: "Email", value: "a@b.test" });
    expect(c.outcome).toEqual({ name: "Email", ok: false });
  });

  it("a copy restarts the 2 seconds and replaces the outcome at once", async () => {
    stubClipboard(async () => {});
    const c = createCopyOutcome();
    await c.copy({ name: "Phone", value: "1" });
    await vi.advanceTimersByTimeAsync(1500);
    await c.copy({ name: "Email", value: "2" });
    expect(c.outcome).toEqual({ name: "Email", ok: true });
    await vi.advanceTimersByTimeAsync(1500);
    expect(c.outcome).toEqual({ name: "Email", ok: true });
    await vi.advanceTimersByTimeAsync(500);
    expect(c.outcome).toBeNull();
  });

  it("an earlier write that settles last does not replace the latest outcome", async () => {
    let release: (() => void) | undefined;
    const slow = new Promise<void>((resolve) => {
      release = resolve;
    });
    let calls = 0;
    stubClipboard(async () => {
      calls += 1;
      if (calls === 1) await slow;
    });
    const c = createCopyOutcome();
    const first = c.copy({ name: "Phone", value: "1" });
    await c.copy({ name: "Email", value: "2" });
    release?.();
    await first;
    expect(c.outcome).toEqual({ name: "Email", ok: true });
  });
});
