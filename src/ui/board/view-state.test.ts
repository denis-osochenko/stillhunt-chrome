import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { STORAGE_KEYS } from "../../platform/storage";
import { PRESETS } from "./model/types";
import {
  DEFAULT_VIEW_STATE,
  readViewState,
  writeViewState,
} from "./view-state";

beforeEach(() => fakeBrowser.reset());

const put = (v: unknown) =>
  fakeBrowser.storage.local.set({ [STORAGE_KEYS.board]: v });

describe("board view state (board HLD §9.3)", () => {
  it("defaults when nothing is stored", async () => {
    expect(await readViewState()).toEqual({
      date: { kind: "any" },
      statuses: [],
      lastExpanded: false,
    });
    expect(DEFAULT_VIEW_STATE.date).toEqual({ kind: "any" });
  });

  it("round-trips a range filter and the expanded flag", async () => {
    const state = {
      date: {
        kind: "range" as const,
        field: "added" as const,
        preset: "custom" as const,
        from: "2026-01-01",
        to: "2026-02-01",
      },
      statuses: ["Applied", ""],
      lastExpanded: true,
    };
    await writeViewState(state);
    expect(await readViewState()).toEqual(state);
  });

  it("round-trips the stale filter", async () => {
    await writeViewState({
      date: { kind: "stale" },
      statuses: [],
      lastExpanded: false,
    });
    expect(await readViewState()).toEqual({
      date: { kind: "stale" },
      statuses: [],
      lastExpanded: false,
    });
  });

  it.each([
    ["a string", "x"],
    ["null", null],
    ["an array", []],
    ["a bad date kind", { date: { kind: "weird" }, lastExpanded: false }],
    [
      "a bad preset",
      { date: { kind: "range", field: "added", preset: "nope" } },
    ],
    ["a bad field", { date: { kind: "range", field: "x", preset: "today" } }],
  ])("malformed (%s) falls back to the defaults", async (_n, v) => {
    await put(v);
    const got = await readViewState();
    expect(got.date).toEqual({ kind: "any" });
    expect(got.lastExpanded).toBe(false);
    expect(got.statuses).toEqual([]);
  });

  it("keeps a valid part when the other is malformed", async () => {
    await put({ date: { kind: "stale" }, lastExpanded: "yes" });
    expect(await readViewState()).toEqual({
      date: { kind: "stale" },
      statuses: [],
      lastExpanded: false,
    });
  });

  it.each([
    ["missing", undefined],
    ["a string", "Applied"],
    ["an object", { a: 1 }],
    ["a mixed array", ["Applied", 3]],
  ])("a %s statuses field reads as []", async (_n, statuses) => {
    await put({ date: { kind: "stale" }, statuses, lastExpanded: true });
    const got = await readViewState();
    expect(got.statuses).toEqual([]);
    expect(got.date).toEqual({ kind: "stale" });
    expect(got.lastExpanded).toBe(true);
  });

  it.each(PRESETS)("accepts the stored preset %s", async (preset) => {
    await put({ date: { kind: "range", field: "added", preset } });
    expect(await readViewState()).toEqual({
      date: { kind: "range", field: "added", preset },
      statuses: [],
      lastExpanded: false,
    });
  });

  it("drops an unknown preset name", async () => {
    await put({ date: { kind: "range", field: "added", preset: "last5" } });
    expect(await readViewState()).toEqual({
      date: { kind: "any" },
      statuses: [],
      lastExpanded: false,
    });
  });

  it("drops malformed custom bounds", async () => {
    await put({
      date: {
        kind: "range",
        field: "added",
        preset: "custom",
        from: 5,
        to: "2026-02-01",
      },
      lastExpanded: false,
    });
    const got = await readViewState();
    expect(got.date).toEqual({
      kind: "range",
      field: "added",
      preset: "custom",
      to: "2026-02-01",
    });
  });
});
