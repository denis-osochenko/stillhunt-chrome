// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { PREDEFINED_DETAILS, type Detail } from "@/tracker/details";
import {
  bandDetails,
  bandMode,
  createDetailsBand,
  OUTCOME_MS,
  outcomeText,
} from "./details-band.svelte";

const LINKEDIN: Detail = {
  name: "LinkedIn",
  value: "https://www.linkedin.com/in/ada",
};
const PHONE: Detail = { name: "Phone", value: "+44 20 7946 0000" };
const EMPTY: Detail = { name: "Website", value: "" };

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My tracker", id: "sheet1" },
    schema: null,
    rows: [],
    unknownLabels: [],
    readOnly: false,
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    details: [LINKEDIN, EMPTY, PHONE],
    ...over,
  };
}

const authExpired = { code: "AuthExpired", message: "Sign in again." } as const;

describe("bandMode", () => {
  it.each<[string, TrackerSnapshot | null, string]>([
    ["no snapshot", null, "hidden"],
    ["no tracker connected", snap({ backend: null }), "hidden"],
    ["connected with values", snap(), "edit"],
    ["connected with no value", snap({ details: [EMPTY] }), "empty"],
    ["connected with an empty list", snap({ details: [] }), "empty"],
    ["a copy stored before the feature", snap({ details: undefined }), "empty"],
    ["read-only with values", snap({ readOnly: true }), "copy"],
    [
      "read-only with no value",
      snap({ readOnly: true, details: [EMPTY] }),
      "hidden",
    ],
    ["sign-in lapsed with values", snap({ error: authExpired }), "copy"],
    [
      "sign-in lapsed with no value",
      snap({ error: authExpired, details: [EMPTY] }),
      "hidden",
    ],
    [
      "sign-in lapsed with no list in the copy",
      snap({ error: authExpired, details: undefined }),
      "hidden",
    ],
    [
      "connected but unreachable",
      snap({ error: { code: "Offline", message: "Offline." } }),
      "edit",
    ],
  ])("%s", (_name, snapshot, mode) => {
    expect(bandMode(snapshot)).toBe(mode);
  });
});

describe("bandDetails", () => {
  it("keeps the details with a value, in sheet order", () => {
    expect(bandDetails(snap())).toEqual([LINKEDIN, PHONE]);
  });
  it("offers none of the predefined names while they have no value", () => {
    expect(PREDEFINED_DETAILS.length).toBeGreaterThan(0);
    expect(bandDetails(snap({ details: undefined }))).toEqual([]);
  });
  it("offers nothing without a tracker", () => {
    expect(bandDetails(null)).toEqual([]);
    expect(bandDetails(snap({ backend: null }))).toEqual([]);
  });
});

describe("outcomeText", () => {
  it("says the outcome in words", () => {
    expect(outcomeText(null)).toBe("");
    expect(outcomeText({ name: "LinkedIn", ok: true })).toBe("LinkedIn copied");
    expect(outcomeText({ name: "LinkedIn", ok: false })).toBe(
      "Couldn't copy LinkedIn",
    );
  });
});

describe("createDetailsBand", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  function band(copy: (text: string) => Promise<boolean>) {
    return createDetailsBand({ snapshot: () => snap(), copy });
  }

  it("takes its mode and its buttons from the snapshot", () => {
    const none = createDetailsBand({
      snapshot: () => null,
      copy: async () => true,
    });
    expect(none.mode).toBe("hidden");
    expect(none.details).toEqual([]);
    const some = band(async () => true);
    expect(some.mode).toBe("edit");
    expect(some.details).toEqual([LINKEDIN, PHONE]);
  });
  it("copies exactly the stored value and shows the outcome for two seconds", async () => {
    const copy = vi.fn(async () => true);
    const b = band(copy);
    expect(b.text).toBe("");
    await b.copy(PHONE);
    expect(copy).toHaveBeenCalledExactlyOnceWith("+44 20 7946 0000");
    expect(b.outcome).toEqual({ name: "Phone", ok: true });
    expect(b.text).toBe("Phone copied");
    vi.advanceTimersByTime(OUTCOME_MS - 1);
    expect(b.text).toBe("Phone copied");
    vi.advanceTimersByTime(1);
    expect(b.text).toBe("");
    expect(b.outcome).toBeNull();
  });
  it("shows a refused copy in words", async () => {
    const b = band(async () => false);
    await b.copy(LINKEDIN);
    expect(b.outcome).toEqual({ name: "LinkedIn", ok: false });
    expect(b.text).toBe("Couldn't copy LinkedIn");
    vi.advanceTimersByTime(OUTCOME_MS);
    expect(b.text).toBe("");
  });
  it("treats a copy that throws as refused", async () => {
    const b = band(async () => {
      throw new Error("no clipboard");
    });
    await b.copy(LINKEDIN);
    expect(b.text).toBe("Couldn't copy LinkedIn");
  });
  it("replaces the outcome at once and restarts the two seconds", async () => {
    const b = band(async () => true);
    await b.copy(PHONE);
    vi.advanceTimersByTime(OUTCOME_MS - 500);
    await b.copy(LINKEDIN);
    expect(b.text).toBe("LinkedIn copied");
    vi.advanceTimersByTime(OUTCOME_MS - 1);
    expect(b.text).toBe("LinkedIn copied");
    vi.advanceTimersByTime(1);
    expect(b.text).toBe("");
  });
  it("lets the latest click answer when the writes settle out of order", async () => {
    let settleFirst: (ok: boolean) => void = () => {};
    const copy = vi
      .fn<(text: string) => Promise<boolean>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            settleFirst = resolve;
          }),
      )
      .mockResolvedValueOnce(true);
    const b = band(copy);
    const first = b.copy(PHONE);
    await b.copy(LINKEDIN);
    settleFirst(false);
    await first;
    expect(b.text).toBe("LinkedIn copied");
  });
  it("shows nothing after it is destroyed", async () => {
    let settle: (ok: boolean) => void = () => {};
    const b = band(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    const pending = b.copy(PHONE);
    b.destroy();
    settle(true);
    await pending;
    expect(b.text).toBe("");
    expect(vi.getTimerCount()).toBe(0);
  });
  it("stops the timer when it is destroyed", async () => {
    const b = band(async () => true);
    await b.copy(PHONE);
    expect(vi.getTimerCount()).toBe(1);
    b.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
