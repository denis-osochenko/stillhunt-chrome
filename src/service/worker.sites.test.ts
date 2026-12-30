import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { PAGE_SENDER, sendAs, sendMessagesAs } from "@@/test/helpers/rpc";
import { createFakeSiteGrants } from "@@/test/fakes/fake-site-grants";
import type { WriteOutcome } from "./contract/outcomes";
import type { TrackerSnapshot } from "./contract/snapshot";
import type { SiteAccess } from "./site-access";
import { startWorker } from "./worker";

const snap = { rows: [], pendingWrites: 0 } as unknown as TrackerSnapshot;
const done: WriteOutcome = { status: "done", result: null };

function fakeAccess(log: string[] = []) {
  return {
    sync: vi.fn(async () => {
      log.push("sync");
    }),
    onGranted: vi.fn(async () => {}),
    onRevoked: vi.fn(async () => {}),
    onSnapshot: vi.fn(async () => {}),
    choose: vi.fn(async () => done),
    dismiss: vi.fn(async () => {}),
    disconnect: vi.fn(async () => {
      log.push("access.disconnect");
    }),
  } satisfies SiteAccess;
}

function fakeService(log: string[] = []) {
  return {
    load: vi.fn(async () => snap),
    write: vi.fn(async () => done),
    retry: vi.fn(async () => {}),
    create: vi.fn(),
    open: vi.fn(),
    discardPending: vi.fn(),
    inspect: vi.fn(),
    disconnect: vi.fn(async () => {
      log.push("service.disconnect");
      return snap;
    }),
    reconnect: vi.fn(),
    cancelPending: vi.fn(),
    undoRemoval: vi.fn(),
    ackFailed: vi.fn(),
    poll: vi.fn(),
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

describe("startWorker site access", () => {
  beforeEach(() => {
    fakeBrowser.reset();
    sendMessagesAs(PAGE_SENDER);
  });
  afterEach(() => vi.restoreAllMocks());

  function start(extra: Partial<Parameters<typeof startWorker>[0]> = {}) {
    const log: string[] = [];
    const access = fakeAccess(log);
    const service = fakeService(log);
    const grants = createFakeSiteGrants();
    let snapCb: (s: TrackerSnapshot) => void = () => {};
    startWorker({
      service,
      openOptions: async () => {},
      openBoard: async () => {},
      onOnline: () => {},
      siteAccess: access,
      grants,
      onSnapshot: (cb) => {
        snapCb = cb;
        return () => {};
      },
      ...extra,
    });
    return {
      log,
      access,
      service,
      grants,
      emit: (s: TrackerSnapshot) => snapCb(s),
    };
  }

  it("site.choose returns the outcome of siteAccess.choose", async () => {
    const { access } = start();
    const out = await sendAs(PAGE_SENDER, {
      rpc: "site.choose",
      params: { siteId: "linkedin", on: true },
    });
    expect(access.choose).toHaveBeenCalledWith("linkedin", true);
    expect(JSON.stringify(out)).toContain("done");
  });

  it("site.dismiss reaches siteAccess.dismiss", async () => {
    const { access } = start();
    await sendAs(PAGE_SENDER, {
      rpc: "site.dismiss",
      params: { siteId: "linkedin" },
    });
    expect(access.dismiss).toHaveBeenCalledWith("linkedin");
  });

  it("disconnect calls siteAccess.disconnect after the service", async () => {
    const { log } = start();
    await sendAs(PAGE_SENDER, { rpc: "tracker.disconnect", params: undefined });
    expect(log.filter((l) => l.includes("disconnect"))).toEqual([
      "service.disconnect",
      "access.disconnect",
    ]);
  });

  it("disconnect still returns the snapshot when site disconnect fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const access = fakeAccess();
    access.disconnect.mockRejectedValue(new Error("boom"));
    start({ siteAccess: access });
    const out = await sendAs(PAGE_SENDER, {
      rpc: "tracker.disconnect",
      params: undefined,
    });
    expect(JSON.stringify(out)).toContain("pendingWrites");
    expect(warn).toHaveBeenCalled();
  });

  it("a snapshot write triggers onSnapshot", async () => {
    const { access, emit } = start();
    emit(snap);
    await flush();
    expect(access.onSnapshot).toHaveBeenCalledWith(snap);
  });

  it("grant events reach onGranted and onRevoked", async () => {
    const { access, grants } = start();
    grants.grant(["https://a/*"]);
    await flush();
    expect(access.onGranted).toHaveBeenCalledWith(["https://a/*"]);
    grants.revoke(["https://a/*"]);
    await flush();
    expect(access.onRevoked).toHaveBeenCalledWith(["https://a/*"]);
  });

  it("sync runs after ready; handlers wait for it too", async () => {
    let release: () => void = () => {};
    const gate = new Promise<boolean>((r) => (release = () => r(true)));
    const { access, grants } = start({ ready: () => gate });
    grants.grant(["https://a/*"]);
    await flush();
    expect(access.sync).not.toHaveBeenCalled();
    expect(access.onGranted).not.toHaveBeenCalled();
    release();
    await flush();
    expect(access.sync).toHaveBeenCalled();
    expect(access.onGranted).toHaveBeenCalled();
  });

  it("sync and grant events do not run while ready() is false", async () => {
    const { access, grants } = start({ ready: async () => false });
    grants.grant(["https://a/*"]);
    await flush();
    expect(access.sync).not.toHaveBeenCalled();
    expect(access.onGranted).not.toHaveBeenCalled();
  });

  it("a failing sync is logged, not thrown", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const access = fakeAccess();
    access.sync.mockRejectedValue(new Error("nope"));
    expect(() => start({ siteAccess: access })).not.toThrow();
    await flush();
    expect(warn).toHaveBeenCalled();
  });
});
