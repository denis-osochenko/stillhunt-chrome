import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { onSiteHealth, parseSiteHealth, readSiteHealth } from "./site-health";

const GOOD = { siteId: "linkedin", state: "layout-changed", at: 5 };

beforeEach(() => fakeBrowser.reset());

describe("parseSiteHealth", () => {
  it("accepts the worker's shape", () => {
    expect(parseSiteHealth(GOOD)).toEqual(GOOD);
  });

  it.each([
    undefined,
    null,
    "x",
    {},
    { ...GOOD, state: "broken" },
    { ...GOOD, at: "5" },
    { ...GOOD, at: Number.NaN },
    { ...GOOD, siteId: 3 },
  ])("treats %j as null", (v) => {
    expect(parseSiteHealth(v)).toBeNull();
  });
});

describe("storage", () => {
  it("reads the stored value, null when missing or malformed", async () => {
    expect(await readSiteHealth()).toBeNull();
    await fakeBrowser.storage.local.set({ "sh:siteHealth": GOOD });
    expect(await readSiteHealth()).toEqual(GOOD);
    await fakeBrowser.storage.local.set({ "sh:siteHealth": { state: 1 } });
    expect(await readSiteHealth()).toBeNull();
  });

  it("pushes changes, malformed ones as null", async () => {
    const seen: unknown[] = [];
    const stop = onSiteHealth((h) => seen.push(h));
    await fakeBrowser.storage.local.set({ "sh:siteHealth": GOOD });
    await fakeBrowser.storage.local.set({ "sh:siteHealth": 7 });
    stop();
    expect(seen).toEqual([GOOD, null]);
  });
});
