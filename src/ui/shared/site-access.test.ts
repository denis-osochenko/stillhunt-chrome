import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { browser } from "wxt/browser";
import type { callRpc as CallRpc } from "@/service/contract/tracker-rpc";
import { browserSiteServices as build } from "./site-access";

// No vi.mock: with isolate: false a mocked "wxt/browser" leaks into later files.
// The shared fake browser gets a permissions stub that afterEach removes.
const perms = {
  request: vi.fn(),
  contains: vi.fn(),
  onAdded: { addListener: vi.fn(), removeListener: vi.fn() },
  onRemoved: { addListener: vi.fn(), removeListener: vi.fn() },
};
const callRpc = vi.fn();
const b = browser as unknown as Record<string, unknown>;
let saved: unknown;
beforeEach(() => {
  vi.clearAllMocks();
  saved = b["permissions"];
  b["permissions"] = perms;
});
afterEach(() => {
  b["permissions"] = saved;
});
const browserSiteServices = () => build(callRpc as unknown as typeof CallRpc);

describe("browserSiteServices", () => {
  it("grant calls permissions.request synchronously", async () => {
    perms.request.mockResolvedValue(true);
    const p = browserSiteServices().grant("linkedin");
    expect(perms.request).toHaveBeenCalledWith({
      origins: ["https://www.linkedin.com/*"],
    });
    await expect(p).resolves.toBe(true);
  });

  it("grant of an unknown id is false without a request", async () => {
    await expect(browserSiteServices().grant("nope")).resolves.toBe(false);
    expect(perms.request).not.toHaveBeenCalled();
  });

  it("granted uses permissions.contains; unknown id is false", async () => {
    perms.contains.mockResolvedValue(true);
    const s = browserSiteServices();
    await expect(s.granted("linkedin")).resolves.toBe(true);
    expect(perms.contains).toHaveBeenCalledWith({
      origins: ["https://www.linkedin.com/*"],
    });
    await expect(s.granted("nope")).resolves.toBe(false);
  });

  it("watchGrants adds and removes both listeners", () => {
    const cb = vi.fn();
    const off = browserSiteServices().watchGrants(cb);
    expect(perms.onAdded.addListener).toHaveBeenCalledWith(cb);
    expect(perms.onRemoved.addListener).toHaveBeenCalledWith(cb);
    off();
    expect(perms.onAdded.removeListener).toHaveBeenCalledWith(cb);
    expect(perms.onRemoved.removeListener).toHaveBeenCalledWith(cb);
  });

  it("choose and dismiss go through callRpc", async () => {
    const outcome = { status: "done", result: null };
    callRpc.mockResolvedValueOnce(outcome).mockResolvedValueOnce(undefined);
    const s = browserSiteServices();
    await expect(s.choose("linkedin", true)).resolves.toBe(outcome);
    expect(callRpc).toHaveBeenCalledWith("site.choose", {
      siteId: "linkedin",
      on: true,
    });
    await expect(s.dismiss("linkedin")).resolves.toBeUndefined();
    expect(callRpc).toHaveBeenCalledWith("site.dismiss", {
      siteId: "linkedin",
    });
  });
});
