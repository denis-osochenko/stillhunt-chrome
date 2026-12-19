import { beforeEach, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { CONTENT_SENDER, sendAs } from "@@/test/helpers/rpc";
import { startWorker } from "./worker";

vi.mock("@/sites/catalog", async (orig) => {
  const real = await orig<typeof import("@/sites/catalog")>();
  const sites = [
    ...real.SITES,
    ...real.SITES.map((s) => ({ ...s, id: "second" })),
  ];
  return {
    ...real,
    SITES: sites,
    siteById: (id: string) => sites.find((s) => s.id === id) ?? null,
  };
});

beforeEach(() => fakeBrowser.reset());

it("two reports handled concurrently both land", async () => {
  startWorker({
    service: { retry: async () => {} } as never,
    openOptions: async () => {},
    onOnline: () => {},
    now: () => 7,
  });
  await Promise.all([
    sendAs(CONTENT_SENDER, {
      rpc: "site.health",
      params: { siteId: "linkedin", state: "layout-changed" },
    }),
    sendAs(CONTENT_SENDER, {
      rpc: "site.health",
      params: { siteId: "second", state: "ok" },
    }),
  ]);
  expect(await fakeBrowser.storage.local.get("sh:siteHealth")).toEqual({
    "sh:siteHealth": {
      linkedin: { state: "layout-changed", at: 7 },
      second: { state: "ok", at: 7 },
    },
  });
});

it("a later ok replaces only its own site's record", async () => {
  startWorker({
    service: { retry: async () => {} } as never,
    openOptions: async () => {},
    onOnline: () => {},
    now: () => 9,
  });
  await fakeBrowser.storage.local.set({
    "sh:siteHealth": {
      second: { state: "layout-changed", at: 1 },
      linkedin: { state: "layout-changed", at: 2 },
    },
  });
  await sendAs(CONTENT_SENDER, {
    rpc: "site.health",
    params: { siteId: "linkedin", state: "ok" },
  });
  expect(await fakeBrowser.storage.local.get("sh:siteHealth")).toEqual({
    "sh:siteHealth": {
      second: { state: "layout-changed", at: 1 },
      linkedin: { state: "ok", at: 9 },
    },
  });
});
