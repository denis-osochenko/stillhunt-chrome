import { beforeEach, describe, expect, it, vi } from "vitest";

const rpc = vi.hoisted(() => vi.fn());
vi.mock("./tracker-rpc", () => ({ callRpc: rpc }));

import type { SiteServices } from "@/content/start-site";
import { pageServices } from "./page-services";

const s = () => pageServices();
// Compile-time: the service side matches what the content side needs.
export const _structural: SiteServices = s();

describe("pageServices", () => {
  beforeEach(() => rpc.mockReset());

  it("sends the page RPCs", async () => {
    rpc.mockResolvedValue({ rows: [] });
    const s = pageServices();
    await s.load(true);
    expect(rpc).toHaveBeenLastCalledWith("page.load", { force: true });
    await s.openOptions();
    expect(rpc).toHaveBeenLastCalledWith("ui.openOptions", undefined);
    await s.openBoard();
    expect(rpc).toHaveBeenLastCalledWith("ui.openBoard", undefined);
  });

  it("reports health with the site id and resolves to nothing", async () => {
    rpc.mockResolvedValue({ stored: true });
    await expect(s().reportHealth("linkedin", "ok")).resolves.toBeUndefined();
    expect(rpc).toHaveBeenCalledWith("site.health", {
      siteId: "linkedin",
      state: "ok",
    });
  });

  it("exposes the storage readers", () => {
    const x = s();
    for (const k of ["snapshot", "onSnapshot", "readSiteOn", "watchSiteOn"])
      expect(typeof x[k as keyof typeof x]).toBe("function");
  });
});
