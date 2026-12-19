import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  readSiteOn,
  readSites,
  watchSiteOn,
  watchSites,
  writeSiteOn,
  writeSites,
  type SitesRecord,
} from "./sites";

beforeEach(() => fakeBrowser.reset());

const REC: SitesRecord = {
  a: { seen: "On", choice: "Off" },
  b: { seen: null, notHere: true },
  c: { seen: "Off" },
};

describe("sites", () => {
  it("reads {} when missing or not an object", async () => {
    expect(await readSites()).toEqual({});
    await fakeBrowser.storage.local.set({ "sh:sites": [1] });
    expect(await readSites()).toEqual({});
    await fakeBrowser.storage.local.set({ "sh:sites": "x" });
    expect(await readSites()).toEqual({});
  });

  it("round-trips without undefined keys", async () => {
    await writeSites(REC);
    expect(await readSites()).toEqual(REC);
    expect(Object.keys((await readSites())["c"] ?? {})).toEqual(["seen"]);
  });

  it("drops malformed entries", async () => {
    await fakeBrowser.storage.local.set({
      "sh:sites": {
        ok: { seen: "On" },
        s1: { seen: "maybe" },
        s2: { choice: "On" },
        s3: "x",
        s4: { seen: null, choice: "Maybe" },
        s5: { seen: null, notHere: false },
        s6: null,
      },
    });
    expect(await readSites()).toEqual({ ok: { seen: "On" } });
  });

  it("watch fires with the parsed record", async () => {
    const seen: SitesRecord[] = [];
    const stop = watchSites((r) => seen.push(r));
    await writeSites(REC);
    stop();
    await writeSites({});
    expect(seen).toEqual([REC]);
  });
});

describe("siteOn", () => {
  it("reads {} when missing, round-trips, drops non-booleans", async () => {
    expect(await readSiteOn()).toEqual({});
    await writeSiteOn({ a: true, b: false });
    expect(await readSiteOn()).toEqual({ a: true, b: false });
    await fakeBrowser.storage.session.set({
      "sh:siteOn": { a: true, b: "yes", c: 1, d: false },
    });
    expect(await readSiteOn()).toEqual({ a: true, d: false });
    await fakeBrowser.storage.session.set({ "sh:siteOn": 5 });
    expect(await readSiteOn()).toEqual({});
  });

  it("watch fires", async () => {
    const seen: unknown[] = [];
    const stop = watchSiteOn((r) => seen.push(r));
    await writeSiteOn({ a: true });
    stop();
    expect(seen).toEqual([{ a: true }]);
  });
});
