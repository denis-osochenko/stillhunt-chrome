// @vitest-environment happy-dom
/** The popup band's rules (my-details HLD §7.1). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { settingsSnap } from "@@/test/helpers/settings";
import { bandFor, createCopier } from "./details-band.svelte";
import type { View } from "./controller.svelte";

const DETAILS = [
  { name: "Full name", value: "Ada" },
  { name: "Email", value: "  " },
  { name: "Phone", value: "+48 600" },
];
const some = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({ details: DETAILS, ...over });
const none = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({ details: null, ...over });
const shown = [DETAILS[0], DETAILS[2]];

describe("bandFor", () => {
  it.each<View>(["loading", "setup"])("is hidden while %s", (view) => {
    expect(bandFor(view, some())).toEqual({ kind: "hidden" });
    expect(bandFor(view, none())).toEqual({ kind: "hidden" });
  });

  it("is hidden without a stored copy", () => {
    expect(bandFor("form", null)).toEqual({ kind: "hidden" });
  });

  it.each<View>(["form", "added"])(
    "lists the details with a value, with Edit, in %s",
    (view) => {
      expect(bandFor(view, some())).toEqual({
        kind: "list",
        details: shown,
        edit: true,
      });
      expect(bandFor(view, none())).toEqual({ kind: "empty" });
    },
  );

  it.each<[View, Partial<TrackerSnapshot>]>([
    ["signin", {}],
    ["readonly", { readOnly: true }],
    ["added", { readOnly: true }],
  ])("lists without Edit in %s", (view, over) => {
    expect(bandFor(view, some(over))).toEqual({
      kind: "list",
      details: shown,
      edit: false,
    });
    expect(bandFor(view, none(over))).toEqual({ kind: "hidden" });
  });

  it("waits while the copy says nothing about the tab", () => {
    const unknown = settingsSnap({ details: undefined });
    expect(bandFor("form", unknown)).toEqual({ kind: "hidden" });
  });

  it("lays the waiting changes over the copy", () => {
    const snapshot = some({
      pendingDetails: [
        {
          id: "1",
          change: {
            kind: "set",
            name: "Email",
            field: "value",
            text: "a@b.c",
          },
        },
      ],
    });
    expect(bandFor("form", snapshot)).toMatchObject({
      details: [DETAILS[0], { name: "Email", value: "a@b.c" }, DETAILS[2]],
    });
  });
});

describe("copier", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const ada = { name: "Full name", value: " Ada\n" };
  const phone = { name: "Phone", value: "+48 600" };

  it("writes the exact value at once and reports it for two seconds", async () => {
    const write = vi.fn(async () => {});
    const copier = createCopier(write);
    const done = copier.copy(ada);
    expect(write).toHaveBeenCalledWith(" Ada\n");
    await done;
    expect(copier.last).toEqual({ name: "Full name", ok: true });
    vi.advanceTimersByTime(1999);
    expect(copier.last).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(copier.last).toBeNull();
  });

  it.each([
    ["a rejected write", () => Promise.reject(new Error("denied"))],
    [
      "a write that throws, as without a clipboard",
      () => {
        throw new TypeError("no clipboard");
      },
    ],
  ])("reports %s", async (_, write) => {
    const copier = createCopier(write);
    await copier.copy(ada);
    expect(copier.last).toEqual({ name: "Full name", ok: false });
    vi.advanceTimersByTime(2000);
    expect(copier.last).toBeNull();
  });

  it("restarts the two seconds with the next copy", async () => {
    const copier = createCopier(async () => {});
    await copier.copy(ada);
    vi.advanceTimersByTime(1500);
    await copier.copy(phone);
    vi.advanceTimersByTime(1500);
    expect(copier.last).toEqual({ name: "Phone", ok: true });
    vi.advanceTimersByTime(500);
    expect(copier.last).toBeNull();
  });

  it("ignores the answer of an earlier copy that comes late", async () => {
    let fail: (e: Error) => void = () => {};
    const copier = createCopier((text) =>
      text === ada.value
        ? new Promise<void>((_, reject) => (fail = reject))
        : Promise.resolve(),
    );
    const first = copier.copy(ada);
    await copier.copy(phone);
    fail(new Error("late"));
    await first;
    expect(copier.last).toEqual({ name: "Phone", ok: true });
  });

  it("is empty in between, so the same detail is announced again", async () => {
    const copier = createCopier(async () => {});
    await copier.copy(ada);
    const again = copier.copy(ada);
    expect(copier.last).toBeNull();
    await again;
    expect(copier.last).toEqual({ name: "Full name", ok: true });
  });

  it("says nothing after destroy", async () => {
    const copier = createCopier(async () => {});
    const done = copier.copy(ada);
    copier.destroy();
    await done;
    expect(copier.last).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });
});
