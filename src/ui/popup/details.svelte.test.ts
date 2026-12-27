import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { settingsSnap } from "@@/test/helpers/settings";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  createCopier,
  detailsBand,
  OUTCOME_MS,
  outcomeText,
} from "./details.svelte";

const PHONE = { name: "Phone", value: "+48" };
const snap = (over: Partial<TrackerSnapshot> = {}, details = [PHONE]) => {
  const base = settingsSnap();
  return settingsSnap({
    schema: { ...(base.schema as NonNullable<typeof base.schema>), details },
    ...over,
  });
};
const EXPIRED = { error: { code: "AuthExpired", message: "" } } as const;

describe("detailsBand", () => {
  it("shows filled details, in order, with Edit", () => {
    expect(
      detailsBand(
        snap({}, [
          { name: "Site", value: "x" },
          { name: "Fax", value: "" },
          PHONE,
        ]),
      ),
    ).toEqual({
      details: [{ name: "Site", value: "x" }, PHONE],
      editable: true,
    });
  });

  it("offers Add when nothing is filled in", () => {
    expect(detailsBand(settingsSnap())).toEqual({
      details: [],
      editable: true,
    });
  });

  it("is hidden without a tracker", () => {
    expect(detailsBand(null)).toBeNull();
    expect(detailsBand(snap({ backend: null }))).toBeNull();
  });

  it.each([
    ["a lapsed sign-in", EXPIRED],
    ["a read-only tracker", { readOnly: true }],
  ])("%s: no Edit, and no band without a value", (_what, over) => {
    expect(detailsBand(snap(over))).toEqual({
      details: [PHONE],
      editable: false,
    });
    expect(detailsBand(snap(over, []))).toBeNull();
  });

  it("a tracker that is only offline can be edited", () => {
    expect(
      detailsBand(
        snap({ stale: true, error: { code: "Offline", message: "" } }),
      )?.editable,
    ).toBe(true);
  });
});

describe("createCopier", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("copies the exact value and shows the outcome for 2 seconds", async () => {
    const copy = vi.fn(async () => {});
    const c = createCopier(copy);
    await c.run(PHONE);
    expect(copy).toHaveBeenCalledExactlyOnceWith("+48");
    expect(c.outcome).toEqual({ name: "Phone", ok: true });
    vi.advanceTimersByTime(OUTCOME_MS - 1);
    expect(c.outcome).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(c.outcome).toBeNull();
  });

  it("the next copy replaces the outcome and restarts the 2 seconds", async () => {
    const c = createCopier(async () => {});
    await c.run(PHONE);
    vi.advanceTimersByTime(1500);
    await c.run({ name: "Site", value: "x" });
    vi.advanceTimersByTime(1500);
    expect(c.outcome).toEqual({ name: "Site", ok: true });
    vi.advanceTimersByTime(500);
    expect(c.outcome).toBeNull();
  });

  it("a rejected or missing clipboard is a failure", async () => {
    const rejected = createCopier(() => Promise.reject(new Error("no")));
    await rejected.run(PHONE);
    expect(rejected.outcome).toEqual({ name: "Phone", ok: false });
    const missing = createCopier(() => {
      throw new TypeError("no clipboard");
    });
    await missing.run(PHONE);
    expect(missing.outcome).toEqual({ name: "Phone", ok: false });
  });

  it("only the last of two copies on their way reports", async () => {
    const ends: Array<() => void> = [];
    const c = createCopier(() => new Promise((r) => ends.push(r)));
    const first = c.run(PHONE);
    const second = c.run({ name: "Site", value: "x" });
    ends[1]?.();
    await second;
    ends[0]?.();
    await first;
    expect(c.outcome).toEqual({ name: "Site", ok: true });
  });

  it("reports nothing after the popup is gone", async () => {
    const c = createCopier(async () => {});
    const p = c.run(PHONE);
    c.destroy();
    await p;
    expect(c.outcome).toBeNull();
  });
});

it("outcomeText is the PRD's wording", () => {
  expect(outcomeText({ name: "LinkedIn", ok: true })).toBe("LinkedIn copied");
  expect(outcomeText({ name: "LinkedIn", ok: false })).toBe(
    "Couldn't copy LinkedIn",
  );
});
