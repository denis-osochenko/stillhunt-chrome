// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { detailsSnap } from "@@/test/helpers/my-details";
import type { View } from "./controller.svelte";
import {
  bandOf,
  createCopying,
  outcomeText,
  OUTCOME_MS,
} from "./details-band.svelte";

const FILLED = [
  { name: "Email", value: "a@b.test" },
  { name: "GitHub", value: "gh/ann" },
];
const EMPTY = [{ name: "Email", value: "" }];
const buttons = (edit: boolean) => ({ kind: "list", details: FILLED, edit });
const hidden = { kind: "hidden" };

describe("bandOf", () => {
  const editable = {};
  const viewOnly = { readOnly: true };
  const lapsed = {
    stale: true,
    error: { code: "AuthExpired", message: "x" },
  } as const;
  it.each<[View, Partial<TrackerSnapshot>, unknown, unknown]>([
    ["loading", editable, hidden, hidden],
    ["setup", editable, hidden, hidden],
    ["signin", lapsed, buttons(false), hidden],
    ["readonly", viewOnly, buttons(false), hidden],
    ["form", editable, buttons(true), { kind: "empty" }],
    ["added", editable, buttons(true), { kind: "empty" }],
    ["added", viewOnly, buttons(false), hidden],
  ])("%s, %j", (view, over, filled, none) => {
    expect(
      bandOf(view, detailsSnap([...FILLED, { name: "X", value: "" }], over)),
    ).toEqual(filled);
    expect(bandOf(view, detailsSnap(EMPTY, over))).toEqual(none);
  });

  it.each<[View, "FileAccess" | "FileProblem"]>([
    ["form", "FileAccess"],
    ["problem", "FileProblem"],
  ])(
    "%s over a file that cannot be written (%s): the copy, without Edit",
    (view, code) => {
      const over = {
        backend: "excel",
        stale: true,
        error: { code, message: "x" },
      } as const;
      expect(bandOf(view, detailsSnap(FILLED, over))).toEqual(buttons(false));
      expect(bandOf(view, detailsSnap(EMPTY, over))).toEqual(hidden);
    },
  );

  it("without a copy of the tracker there is nothing", () => {
    expect(bandOf("signin", null)).toEqual(hidden);
    expect(bandOf("setup", null)).toEqual(hidden);
  });
});

describe("createCopying", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());
  const email = { name: "Email", value: "a@b.test\u00a0 " };
  const github = { name: "GitHub", value: "gh" };
  const settled = () => vi.advanceTimersByTimeAsync(0);

  it("hands the exact value over within the click, then tells it for 2 seconds", async () => {
    const copy = vi.fn(async () => {});
    const c = createCopying(copy);
    c.copy(email);
    expect(copy).toHaveBeenCalledExactlyOnceWith(email.value);
    expect(c.outcome).toBeNull();
    await settled();
    expect(c.outcome).toEqual({ name: "Email", ok: true });
    expect(c.announcement).toBe("Email copied");
    await vi.advanceTimersByTimeAsync(OUTCOME_MS - 1);
    expect(c.outcome).not.toBeNull();
    await vi.advanceTimersByTimeAsync(1);
    expect(c.outcome).toBeNull();
    expect(c.announcement).toBe("");
  });

  it("another copy replaces the outcome and gets 2 seconds of its own", async () => {
    const c = createCopying(async () => {});
    c.copy(email);
    await vi.advanceTimersByTimeAsync(1500);
    c.copy(github);
    await settled();
    expect(c.outcome).toEqual({ name: "GitHub", ok: true });
    await vi.advanceTimersByTimeAsync(1500);
    expect(c.outcome).not.toBeNull();
    await vi.advanceTimersByTimeAsync(500);
    expect(c.outcome).toBeNull();
  });

  it("empties the announcement first, so the same text twice is read out twice", async () => {
    const c = createCopying(async () => {});
    c.copy(email);
    await settled();
    c.copy(email);
    expect(c.announcement).toBe("");
    await settled();
    expect(c.announcement).toBe("Email copied");
  });

  it("a slow failure never replaces a newer success", async () => {
    let fail!: () => void;
    const copy = vi
      .fn<(text: string) => Promise<void>>()
      .mockImplementationOnce(
        () => new Promise((_, no) => (fail = () => no(new Error("x")))),
      )
      .mockResolvedValue();
    const c = createCopying(copy);
    c.copy(email);
    c.copy(github);
    await settled();
    fail();
    await settled();
    expect(c.outcome).toEqual({ name: "GitHub", ok: true });
    expect(c.announcement).toBe("GitHub copied");
  });

  it.each([
    ["rejects", async () => Promise.reject(new Error("denied"))],
    [
      "throws: no clipboard at all",
      () => {
        throw new TypeError("undefined");
      },
    ],
  ])("a clipboard that %s is a failed copy", async (_, copy) => {
    const c = createCopying(copy);
    c.copy(email);
    await settled();
    expect(c.outcome).toEqual({ name: "Email", ok: false });
    expect(c.announcement).toBe("Couldn't copy Email");
  });

  it("destroy leaves no timer and drops a late answer", async () => {
    const c = createCopying(async () => {});
    c.copy(email);
    await settled();
    c.copy(github);
    c.destroy();
    await settled();
    expect(vi.getTimerCount()).toBe(0);
    expect(c.outcome).toEqual({ name: "Email", ok: true });
  });
});

describe("outcomeText", () => {
  it("names the detail", () => {
    expect(outcomeText({ name: "LinkedIn", ok: true })).toBe("LinkedIn copied");
    expect(outcomeText({ name: "LinkedIn", ok: false })).toBe(
      "Couldn't copy LinkedIn",
    );
  });
});
