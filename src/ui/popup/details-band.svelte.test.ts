import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { bandModel, createCopier, outcomeText } from "./details-band.svelte";

const FILLED = [
  { name: "Full name", value: "" },
  { name: "Phone", value: "+48 555" },
];
const snap = (over: Partial<TrackerSnapshot> = {}) =>
  ({
    backend: "google-sheets",
    readOnly: false,
    details: FILLED,
    ...over,
  }) as TrackerSnapshot;
const signedOut = { code: "AuthExpired", message: "x" } as const;
const PHONE = [{ name: "Phone", value: "+48 555" }];

describe("bandModel", () => {
  it.each([
    ["no copy", null],
    ["no tracker", snap({ backend: null })],
    [
      "details never read, signed out",
      snap({ details: undefined, error: signedOut }),
    ],
    ["signed out, nothing filled", snap({ details: [], error: signedOut })],
    ["view-only, nothing filled", snap({ details: null, readOnly: true })],
  ])("shows nothing with %s", (_what, s) => {
    expect(bandModel(s)).toBeNull();
  });

  it("offers the filled details with Edit", () => {
    expect(bandModel(snap())).toEqual({
      kind: "copy",
      details: PHONE,
      editable: true,
    });
  });

  it.each([
    ["signed out", { error: signedOut }],
    ["view-only", { readOnly: true }],
  ])("offers them without Edit when %s", (_what, over) => {
    expect(bandModel(snap(over))).toEqual({
      kind: "copy",
      details: PHONE,
      editable: false,
    });
  });

  it.each([
    ["no tab", null],
    ["details never read", undefined],
    ["every value empty", [{ name: "Phone", value: "" }]],
    ["every detail removed", []],
  ])("invites to add with %s", (_what, details) => {
    expect(bandModel(snap({ details }))).toEqual({ kind: "empty" });
  });

  it("includes changes still waiting to be saved", () => {
    const model = bandModel(
      snap({
        details: null,
        pendingDetails: [
          { id: "1", change: { kind: "value", name: "Email", value: "a@b" } },
        ],
      }),
    );
    expect(model).toMatchObject({ details: [{ name: "Email", value: "a@b" }] });
  });
});

describe("createCopier", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const a = { name: "A", value: "1" };
  const b = { name: "B", value: "2" };

  it("writes the value as it is, inside the call", () => {
    const copy = vi.fn(async () => {});
    createCopier(copy).copy({ name: "Phone", value: "+48  555" });
    expect(copy).toHaveBeenCalledWith("+48  555");
  });

  it("shows the outcome for two seconds; a later copy restarts them", async () => {
    const copier = createCopier(async () => {});
    copier.copy(a);
    await vi.advanceTimersByTimeAsync(1500);
    expect(outcomeText(copier.outcome)).toBe("A copied");
    copier.copy(b);
    await vi.advanceTimersByTimeAsync(1999);
    expect(outcomeText(copier.outcome)).toBe("B copied");
    await vi.advanceTimersByTimeAsync(1);
    expect(outcomeText(copier.outcome)).toBe("");
  });

  it.each([
    ["a rejected write", () => Promise.reject(new Error("denied"))],
    [
      "no clipboard",
      (): Promise<void> => {
        throw new TypeError("undefined");
      },
    ],
  ])("says it could not copy after %s", async (_what, copy) => {
    const copier = createCopier(copy);
    copier.copy(a);
    await vi.advanceTimersByTimeAsync(0);
    expect(outcomeText(copier.outcome)).toBe("Couldn't copy A");
  });

  it("ignores a slow earlier copy", async () => {
    let finish = () => {};
    const copier = createCopier((text) =>
      text === "1" ? new Promise<void>((r) => (finish = r)) : Promise.resolve(),
    );
    copier.copy(a);
    copier.copy(b);
    await vi.advanceTimersByTimeAsync(0);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(outcomeText(copier.outcome)).toBe("B copied");
  });

  it("stays quiet once destroyed", async () => {
    const copier = createCopier(async () => {});
    copier.copy(a);
    copier.destroy();
    await vi.advanceTimersByTimeAsync(0);
    expect(copier.outcome).toBeNull();
  });
});
