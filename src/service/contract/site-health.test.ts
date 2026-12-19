import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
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
