// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Detail } from "@/tracker/details";
import type { View } from "./controller.svelte";
import { createDetailsBand } from "./details.svelte";

const LIST: Detail[] = [
  { name: "Full name", value: "Alex Morgan" },
  { name: "Email", value: "" },
  { name: "Phone", value: " +48 555 " },
];

function setup(
  view: View = "form",
  details: Detail[] | undefined = LIST,
  copyText: (t: string) => Promise<void> = vi.fn(async () => {}),
) {
  const state = $state<{ view: View; details: Detail[] | undefined }>({
    view,
    details,
  });
  const band = createDetailsBand({
    view: () => state.view,
    details: () => state.details,
    copyText,
  });
  return { band, state, copyText };
}

/** A clipboard whose writes are answered by hand, in any order. */
function manualClipboard() {
  const calls: { ok: () => void; fail: () => void }[] = [];
  const copyText = vi.fn(
    () =>
      new Promise<void>((resolve, reject) => {
        calls.push({ ok: resolve, fail: () => reject(new Error("no")) });
      }),
  );
  return { calls, copyText };
}

const tick = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const phone = LIST[2] as Detail;
const full = LIST[0] as Detail;

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe("what the band holds", () => {
  it.each(["loading", "setup"] as const)("nothing in %s", (view) => {
    expect(setup(view).band.content).toBeNull();
  });

  it.each(["form", "added"] as const)("filled details with Edit in %s", (v) => {
    const c = setup(v).band.content;
    expect(c?.editable).toBe(true);
    expect(c?.filled.map((d) => d.name)).toEqual(["Full name", "Phone"]);
  });

  it.each(["signin", "readonly"] as const)(
    "filled details without Edit in %s; none when nothing is filled",
    (view) => {
      expect(setup(view).band.content?.editable).toBe(false);
      expect(setup(view).band.content?.filled).toHaveLength(2);
      expect(setup(view, [{ name: "a", value: "" }]).band.content).toBeNull();
    },
  );

  it("connected with nothing filled keeps an empty, editable band", () => {
    expect(setup("form", []).band.content).toEqual({
      filled: [],
      editable: true,
    });
  });

  it("shows nothing until the details are read, then follows them", () => {
    const { band, state } = setup();
    state.details = undefined;
    expect(band.content).toBeNull();
    state.details = [{ name: "GitHub", value: "g" }];
    expect(band.content?.filled).toHaveLength(1);
  });
});

describe("copying", () => {
  it("copies the value exactly, at once, and tells the outcome for 2 seconds", async () => {
    const { band, copyText } = setup();
    const done = band.copy(phone);
    expect(copyText).toHaveBeenCalledWith(" +48 555 ");
    await done;
    expect(band.outcome).toMatchObject({
      name: "Phone",
      copied: true,
      text: "Phone copied",
    });
    await tick(1999);
    expect(band.outcome).not.toBeNull();
    await tick(1);
    expect(band.outcome).toBeNull();
  });

  it.each([
    ["rejects", () => Promise.reject(new Error("denied"))],
    [
      "throws",
      () => {
        throw new TypeError("no clipboard");
      },
    ],
  ])("a clipboard that %s is told as a failure", async (_, copyText) => {
    const { band } = setup("form", LIST, copyText);
    await band.copy(phone);
    expect(band.outcome).toMatchObject({
      name: "Phone",
      copied: false,
      text: "Couldn't copy Phone",
    });
    await tick(2000);
    expect(band.outcome).toBeNull();
  });

  it("another copy replaces the outcome and restarts the 2 seconds", async () => {
    const { band } = setup();
    await band.copy(phone);
    await tick(1500);
    await band.copy(full);
    expect(band.outcome?.text).toBe("Full name copied");
    await tick(1999);
    expect(band.outcome?.text).toBe("Full name copied");
    await tick(1);
    expect(band.outcome).toBeNull();
  });

  it.each(["ok", "fail"] as const)(
    "an older answer (%s) after the latest one is ignored",
    async (late) => {
      const { calls, copyText } = manualClipboard();
      const { band } = setup("form", LIST, copyText);
      void band.copy(phone);
      void band.copy(full);
      calls[1]?.ok();
      await tick(500);
      calls[0]?.[late]();
      await tick();
      expect(band.outcome?.text).toBe("Full name copied");
      await tick(1500);
      expect(band.outcome).toBeNull();
    },
  );

  it("an older answer before the latest one shows nothing", async () => {
    const { calls, copyText } = manualClipboard();
    const { band } = setup("form", LIST, copyText);
    void band.copy(phone);
    void band.copy(full);
    calls[0]?.ok();
    await tick();
    expect(band.outcome).toBeNull();
    calls[1]?.fail();
    await tick();
    expect(band.outcome?.text).toBe("Couldn't copy Full name");
  });

  it("destroy clears the timer and ignores a late answer", async () => {
    const { calls, copyText } = manualClipboard();
    const { band } = setup("form", LIST, copyText);
    void band.copy(phone);
    calls[0]?.ok();
    await tick();
    expect(vi.getTimerCount()).toBe(1);
    void band.copy(full);
    band.destroy();
    expect(vi.getTimerCount()).toBe(0);
    calls[1]?.ok();
    await tick();
    expect(vi.getTimerCount()).toBe(0);
  });
});

it("the same copy twice in a row is told twice: its words go away in between", async () => {
  const { calls, copyText } = manualClipboard();
  const { band } = setup("form", LIST, copyText);
  void band.copy(phone);
  calls[0]?.ok();
  await tick();
  expect(band.outcome?.text).toBe("Phone copied");
  void band.copy(phone);
  expect(band.outcome).toBeNull();
  calls[1]?.ok();
  await tick();
  expect(band.outcome?.text).toBe("Phone copied");
});
