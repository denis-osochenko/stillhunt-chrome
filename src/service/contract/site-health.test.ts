import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  createHealthWriter,
  onSiteHealths,
  parseSiteHealths,
  readSiteHealths,
} from "./site-health";

const REC = { state: "layout-changed", at: 5 };
const GOOD = { siteId: "linkedin", ...REC };

beforeEach(() => fakeBrowser.reset());

describe("parseSiteHealths", () => {
  it("reads the per-site map", () => {
    expect(parseSiteHealths({ linkedin: REC })).toEqual([GOOD]);
  });

  it("reads the old single record as no reports", () => {
    expect(parseSiteHealths(GOOD)).toEqual([]);
  });

  it.each([
    undefined,
    null,
    "x",
    7,
    [],
    {},
    { linkedin: null },
    { linkedin: { ...REC, state: "broken" } },
    { linkedin: { ...REC, at: "5" } },
    { linkedin: { ...REC, at: Number.NaN } },
    { unknown: REC },
    { linkedin: "ok" },
    { linkedin: { state: "nope", at: 1 } },
    { linkedin: { state: "ok", at: "1" } },
    { linkedin: { state: "ok", at: Number.POSITIVE_INFINITY } },
    { unknownSite: { state: "ok", at: 1 } },
    { siteId: "linkedin", state: "ok", at: 1 },
  ])("treats %j as no reports", (v) => {
    expect(parseSiteHealths(v)).toEqual([]);
  });
});

describe("storage", () => {
  it("reads the stored value, empty when missing or malformed", async () => {
    expect(await readSiteHealths()).toEqual([]);
    await fakeBrowser.storage.local.set({ "sh:siteHealth": { linkedin: REC } });
    expect(await readSiteHealths()).toEqual([GOOD]);
    await fakeBrowser.storage.local.set({ "sh:siteHealth": GOOD });
    expect(await readSiteHealths()).toEqual([]);
  });

  it("pushes changes, malformed ones as empty", async () => {
    const seen: unknown[] = [];
    const stop = onSiteHealths((h) => seen.push(h));
    await fakeBrowser.storage.local.set({ "sh:siteHealth": { linkedin: REC } });
    await fakeBrowser.storage.local.set({ "sh:siteHealth": 7 });
    stop();
    expect(seen).toEqual([[GOOD], []]);
  });
});

describe("createHealthWriter", () => {
  const ids = ["linkedin", "second"];

  it("two reports handled concurrently both land", async () => {
    const report = createHealthWriter(() => 7, ids);
    await Promise.all([
      report("linkedin", "layout-changed"),
      report("second", "ok"),
    ]);
    expect(await fakeBrowser.storage.local.get("sh:siteHealth")).toEqual({
      "sh:siteHealth": {
        linkedin: { state: "layout-changed", at: 7 },
        second: { state: "ok", at: 7 },
      },
    });
  });

  it("a later ok replaces only its own site's record", async () => {
    await fakeBrowser.storage.local.set({
      "sh:siteHealth": {
        second: { state: "layout-changed", at: 1 },
        linkedin: { state: "layout-changed", at: 2 },
      },
    });
    await createHealthWriter(() => 9, ids)("linkedin", "ok");
    expect(await fakeBrowser.storage.local.get("sh:siteHealth")).toEqual({
      "sh:siteHealth": {
        second: { state: "layout-changed", at: 1 },
        linkedin: { state: "ok", at: 9 },
      },
    });
  });

  it("a failed write does not block the next report", async () => {
    const report = createHealthWriter(() => 1, ids);
    const set = vi
      .spyOn(fakeBrowser.storage.local, "set")
      .mockRejectedValueOnce(new Error("quota"));
    await expect(report("linkedin", "ok")).rejects.toThrow("quota");
    set.mockRestore();
    await report("second", "ok");
    expect(await readSiteHealths()).toEqual([]);
    expect(await fakeBrowser.storage.local.get("sh:siteHealth")).toEqual({
      "sh:siteHealth": { second: { state: "ok", at: 1 } },
    });
  });
});
