import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Mock } from "vitest";
import { createFakeSiteGrants } from "@@/test/fakes/fake-site-grants";
import type { FakeSiteGrants } from "@@/test/fakes/fake-site-grants";
import { settingsSnap } from "@@/test/helpers/settings";
import type { WriteOutcome } from "./contract/outcomes";
import type { SitesRecord } from "./contract/sites";
import type { TrackerSnapshot } from "./contract/snapshot";
import { createSiteAccess } from "./site-access";
import type { SiteAccess, SiteAccessDeps } from "./site-access";

const ORIGIN = "https://www.linkedin.com/*";
const ORIGINS = [ORIGIN];
const done: WriteOutcome = { status: "done", result: null };

function snap(value?: string): TrackerSnapshot {
  const base = settingsSnap();
  if (!base.schema) throw new Error("fixture has no schema");
  return {
    ...base,
    schema: {
      ...base.schema,
      settings: value === undefined ? {} : { linkedinPages: value },
    },
  };
}

let grants: FakeSiteGrants;
let record: SitesRecord;
let siteOn: Record<string, boolean>;
let queueSetting: Mock<SiteAccessDeps["queueSetting"]>;
let access: SiteAccess;

beforeEach(() => {
  grants = createFakeSiteGrants();
  record = {};
  siteOn = {};
  queueSetting = vi.fn<SiteAccessDeps["queueSetting"]>(async () => done);
  access = createSiteAccess({
    grants,
    sites: {
      read: async () => structuredClone(record),
      write: async (r) => {
        record = structuredClone(r);
      },
    },
    siteOn: {
      write: async (r) => {
        siteOn = { ...r };
      },
    },
    queueSetting: (k, v) => queueSetting(k, v),
  });
});

const count = (m: string): number =>
  grants.calls.filter((c) => c.method === m).length;

describe("sync", () => {
  it("sync registers granted", async () => {
    grants.granted.add(ORIGIN);
    await access.sync();
    expect(grants.scripts.get("site:linkedin")).toEqual({
      id: "site:linkedin",
      matches: ORIGINS,
      js: ["content-scripts/linkedin.js"],
      css: ["content-scripts/linkedin.css"],
    });
  });

  it("sync unregisters revoked", async () => {
    grants.granted.add(ORIGIN);
    await access.sync();
    grants.granted.clear();
    await access.sync();
    expect(grants.scripts.size).toBe(0);
  });

  it("sync is idempotent", async () => {
    grants.granted.add(ORIGIN);
    await access.sync();
    await access.sync();
    expect(count("register")).toBe(1);
    grants.granted.clear();
    await access.sync();
    await access.sync();
    expect(count("unregister")).toBe(1);
  });

  it("sync writes siteOn", async () => {
    await access.sync();
    expect(siteOn).toEqual({ linkedin: false });
    grants.granted.add(ORIGIN);
    await access.sync();
    expect(siteOn).toEqual({ linkedin: true });
  });
});

describe("permission events", () => {
  it("onGranted injects open tabs and clears notHere", async () => {
    record = { linkedin: { seen: "On", notHere: true } };
    grants.granted.add(ORIGIN);
    await access.onGranted(ORIGINS);
    expect(
      grants.calls.find((c) => c.method === "injectOpenTabs")?.args,
    ).toEqual([
      ORIGINS,
      ["content-scripts/linkedin.js"],
      ["content-scripts/linkedin.css"],
    ]);
    expect(record).toEqual({ linkedin: { seen: "On" } });
    expect(grants.scripts.has("site:linkedin")).toBe(true);
  });

  it("onGranted ignores unrelated origins", async () => {
    await access.onGranted(["https://example.com/*"]);
    expect(count("injectOpenTabs")).toBe(0);
    expect(record).toEqual({});
  });

  it("onRevoked sets notHere", async () => {
    await access.onRevoked(ORIGINS);
    expect(record).toEqual({ linkedin: { seen: null, notHere: true } });
    expect(siteOn).toEqual({ linkedin: false });
  });
});

describe("onSnapshot", () => {
  it("On to Off revokes", async () => {
    record = { linkedin: { seen: "On" } };
    grants.granted.add(ORIGIN);
    await access.onSnapshot(snap("Off"));
    expect(grants.granted.size).toBe(0);
    expect(record.linkedin?.seen).toBe("Off");
  });

  it("Off to On clears notHere", async () => {
    record = { linkedin: { seen: "Off", notHere: true } };
    await access.onSnapshot(snap("On"));
    expect(record).toEqual({ linkedin: { seen: "On" } });
  });

  it("missing row never revokes", async () => {
    record = { linkedin: { seen: null } };
    grants.granted.add(ORIGIN);
    await access.onSnapshot(snap());
    expect(count("remove")).toBe(0);
    expect(grants.granted.size).toBe(1);
  });

  it("row removed (On to null) does nothing", async () => {
    record = { linkedin: { seen: "On" } };
    grants.granted.add(ORIGIN);
    await access.onSnapshot(snap());
    expect(count("remove")).toBe(0);
    expect(record.linkedin?.seen).toBeNull();
  });

  it("same value does nothing", async () => {
    record = { linkedin: { seen: "On" } };
    const write = vi.fn();
    const a = createSiteAccess({
      grants,
      sites: { read: async () => record, write },
      siteOn: { write: async () => undefined },
      queueSetting: async () => done,
    });
    await a.onSnapshot(snap("On"));
    expect(write).not.toHaveBeenCalled();
  });

  it("pending choice wins", async () => {
    record = { linkedin: { seen: "Off", choice: "On" } };
    grants.granted.add(ORIGIN);
    // The write is still queued.
    await access.onSnapshot({ ...snap("Off"), pendingWrites: 1 });
    expect(count("remove")).toBe(0);
    expect(record).toEqual({ linkedin: { seen: "Off", choice: "On" } });
    await access.onSnapshot(snap("On"));
    expect(record).toEqual({ linkedin: { seen: "On" } });
    expect(count("remove")).toBe(0);
  });

  it("a write that failed, was cancelled or went to another tracker drops the choice", async () => {
    // Editable tracker, nothing queued: the sheet's value is final.
    record = { linkedin: { seen: "Off", choice: "On" } };
    grants.granted.add(ORIGIN);
    await access.onSnapshot(snap("Off"));
    expect(record).toEqual({ linkedin: { seen: "Off" } });
    expect(count("remove")).toBe(0);
    // Later sheet changes act again: another device turns it on, then off.
    await access.onSnapshot(snap("On"));
    await access.onSnapshot(snap("Off"));
    expect(count("remove")).toBe(1);
  });

  it("a view-only tracker keeps the choice; once editable it is dropped", async () => {
    record = { linkedin: { seen: null, choice: "On" } };
    grants.granted.add(ORIGIN);
    await access.onSnapshot({ ...snap(), readOnly: true });
    expect(record.linkedin?.choice).toBe("On");
    await access.onSnapshot(snap());
    expect(record).toEqual({ linkedin: { seen: null } });
    expect(count("remove")).toBe(0);
  });

  it.each(["FileAccess", "FileProblem", "FileNotHere"] as const)(
    "a copy beside %s decides nothing: the choice waits, access stays",
    async (code) => {
      record = {
        linkedin: { seen: "On", choice: "Off" },
      };
      const before = structuredClone(record);
      const stale = { stale: true, error: { code, message: "" } };
      await access.onSnapshot({ ...snap("On"), ...stale });
      expect(record).toEqual(before);
      record = { linkedin: { seen: "On" } };
      await access.onSnapshot({ ...snap("Off"), ...stale });
      expect([record, count("remove")]).toEqual([
        { linkedin: { seen: "On" } },
        0,
      ]);
    },
  );

  it("no schema is skipped", async () => {
    record = { linkedin: { seen: "On" } };
    grants.granted.add(ORIGIN);
    await access.onSnapshot({ ...snap("Off"), schema: null });
    expect(count("remove")).toBe(0);
    expect(record).toEqual({ linkedin: { seen: "On" } });
  });
});

describe("choose, dismiss, disconnect", () => {
  it("choose on queues On", async () => {
    const out = await access.choose("linkedin", true);
    expect(out).toBe(done);
    expect(queueSetting).toHaveBeenCalledWith("linkedinPages", "On");
    expect(record.linkedin?.choice).toBe("On");
  });

  it("choose off queues Off and removes", async () => {
    grants.granted.add(ORIGIN);
    await access.choose("linkedin", false);
    expect(queueSetting).toHaveBeenCalledWith("linkedinPages", "Off");
    expect(grants.granted.size).toBe(0);
    expect(record.linkedin?.choice).toBe("Off");
  });

  it("readOnly keeps choice", async () => {
    queueSetting.mockResolvedValue({
      status: "failed",
      error: { code: "ReadOnly", message: "view-only" },
    });
    const out = await access.choose("linkedin", true);
    expect(out.status).toBe("failed");
    expect(record.linkedin?.choice).toBe("On");
  });

  it("choose unknown site throws BadRequest", async () => {
    await expect(access.choose("nope", true)).rejects.toMatchObject({
      code: "BadRequest",
    });
    expect(queueSetting).not.toHaveBeenCalled();
  });

  it("dismiss sets notHere", async () => {
    await access.dismiss("linkedin");
    expect(record.linkedin).toEqual({ seen: null, notHere: true });
    await expect(access.dismiss("nope")).rejects.toMatchObject({
      code: "BadRequest",
    });
  });

  it("disconnect removes grants and clears record", async () => {
    record = { linkedin: { seen: "On", choice: "On" } };
    grants.granted.add(ORIGIN);
    await access.disconnect();
    expect(grants.granted.size).toBe(0);
    expect(record).toEqual({});
  });
});

describe("serialization", () => {
  it("a failing call does not block the next", async () => {
    const failing = createSiteAccess({
      grants,
      sites: {
        read: async () => {
          throw new Error("boom");
        },
        write: async () => undefined,
      },
      siteOn: { write: async () => undefined },
      queueSetting: async () => done,
    });
    const first = failing.dismiss("linkedin");
    const second = failing.sync();
    await expect(first).rejects.toThrow("boom");
    await expect(second).resolves.toBeUndefined();
  });
});
