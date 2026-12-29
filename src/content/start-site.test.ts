// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SiteAdapter } from "@/sites/types";
import type { PageEnv } from "./page";
import { startSite, type SiteServices } from "./start-site";

const hoisted = vi.hoisted(() => ({
  env: undefined as unknown,
  orphan: vi.fn(),
  start: vi.fn(),
}));

vi.mock("./page", async (orig) => ({
  ...(await orig<typeof import("./page")>()),
  startPage: (env: unknown) => {
    hoisted.env = env;
    hoisted.start();
    return { dispose: vi.fn(), orphan: hoisted.orphan };
  },
}));

const fakeBrowser = vi.hoisted(() => ({
  runtime: { id: "ext" as string | undefined },
}));
vi.mock("wxt/browser", () => ({ browser: fakeBrowser }));

const adapter = { id: "demo", name: "Demo" } as unknown as SiteAdapter;
const flush = () => new Promise((r) => setTimeout(r, 0));
const env = () => hoisted.env as PageEnv;

function services(over: Partial<SiteServices> = {}): SiteServices {
  return {
    snapshot: vi.fn(async () => null),
    onSnapshot: vi.fn(() => () => {}),
    load: vi.fn(async () => ({
      rows: [],
      loadedAt: null,
      freshMinutes: 720,
      tones: {},
    })),
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    reportHealth: vi.fn(async () => {}),
    readSiteOn: vi.fn(async () => ({})),
    watchSiteOn: vi.fn(() => () => {}),
    ...over,
  };
}
const ctx = { onInvalidated: vi.fn() };

describe("startSite", () => {
  beforeEach(() => {
    hoisted.env = undefined;
    hoisted.orphan.mockClear();
    hoisted.start.mockClear();
    delete (globalThis as { __shPage?: boolean }).__shPage;
  });
  afterEach(() => vi.restoreAllMocks());

  it("starts the page and registers the invalidation handler", async () => {
    startSite({ adapter, ctx, services: services() });
    await flush();
    expect(hoisted.start).toHaveBeenCalledTimes(1);
    expect(ctx.onInvalidated).toHaveBeenCalledTimes(1);
  });

  it("orphans the page once the extension id is gone, not before", async () => {
    const c = { onInvalidated: vi.fn() };
    startSite({ adapter, ctx: c, services: services() });
    await flush();
    const cb = c.onInvalidated.mock.calls[0]?.[0] as () => void;
    cb();
    expect(hoisted.orphan).not.toHaveBeenCalled();
    fakeBrowser.runtime.id = undefined;
    try {
      cb();
    } finally {
      fakeBrowser.runtime.id = "ext";
    }
    expect(hoisted.orphan).toHaveBeenCalledTimes(1);
  });

  it("never starts a site switched off", async () => {
    startSite({
      adapter,
      ctx,
      services: services({ readSiteOn: async () => ({ demo: false }) }),
    });
    await flush();
    expect(hoisted.start).not.toHaveBeenCalled();
  });

  it("orphans the page when a call fails with context invalidated", async () => {
    const s = services({
      load: vi.fn(async () => {
        throw new Error("Extension context invalidated.");
      }),
    });
    startSite({ adapter, ctx, services: s });
    await flush();
    await expect(env().load(true)).rejects.toThrow(/context invalidated/i);
    expect(hoisted.orphan).toHaveBeenCalledTimes(1);
  });

  it("does not orphan on other errors", async () => {
    const s = services({
      snapshot: vi.fn(async () => {
        throw new Error("boom");
      }),
    });
    startSite({ adapter, ctx, services: s });
    await flush();
    await expect(env().snapshot()).rejects.toThrow("boom");
    expect(hoisted.orphan).not.toHaveBeenCalled();
  });

  it("reports health under the adapter id and warns on a bad state", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = services();
    startSite({ adapter, ctx, services: s });
    await flush();
    env().reportHealth("ok");
    expect(warn).not.toHaveBeenCalled();
    env().reportHealth("layout-changed");
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("Demo"));
    expect(s.reportHealth).toHaveBeenCalledWith("demo", "layout-changed");
    await flush();
  });

  it("swallows a failed health report", async () => {
    const s = services({
      reportHealth: vi.fn(async () => {
        throw new Error("x");
      }),
    });
    startSite({ adapter, ctx, services: s });
    await flush();
    env().reportHealth("ok");
    await flush();
    expect(s.reportHealth).toHaveBeenCalledWith("demo", "ok");
  });

  it("opens options through the guard and forwards load", async () => {
    const s = services();
    startSite({ adapter, ctx, services: s });
    await flush();
    env().openOptions();
    await env().load(true);
    expect(s.openOptions).toHaveBeenCalled();
    expect(s.load).toHaveBeenCalledWith(true);
  });
});

describe("startSite board", () => {
  it("passes the click that opens the board to the service", async () => {
    delete (globalThis as { __shPage?: boolean }).__shPage;
    const openBoard = vi.fn(async () => {});
    startSite({ adapter, ctx, services: services({ openBoard }) });
    await flush();
    env().openBoard();
    await flush();
    expect(openBoard).toHaveBeenCalledTimes(1);
  });
});
