import { describe, expect, it, vi } from "vitest";
import { createFakeSiteGrants } from "./fake-site-grants";

const O = ["https://x.example/*"];

describe("createFakeSiteGrants", () => {
  it("grant and revoke update the set and fire listeners", async () => {
    const g = createFakeSiteGrants();
    const a = vi.fn();
    const r = vi.fn();
    g.onAdded(a);
    g.onRemoved(r);
    expect(await g.contains(O)).toBe(false);
    g.grant(O);
    expect(a).toHaveBeenCalledWith(O);
    expect(await g.contains(O)).toBe(true);
    g.revoke(O);
    expect(r).toHaveBeenCalledWith(O);
    expect(await g.contains(O)).toBe(false);
  });

  it("remove fires onRemoved like Chrome", async () => {
    const g = createFakeSiteGrants();
    const r = vi.fn();
    g.onRemoved(r);
    g.grant(O);
    await g.remove(O);
    expect(r).toHaveBeenCalledWith(O);
    expect(g.granted.size).toBe(0);
  });

  it("tracks registered scripts and logs calls", async () => {
    const g = createFakeSiteGrants();
    await g.register({ id: "s", matches: O, js: ["a.js"], css: [] });
    expect(await g.registered()).toEqual(["s"]);
    await g.unregister("s");
    expect(await g.registered()).toEqual([]);
    expect(g.calls.map((c) => c.method)).toEqual([
      "register",
      "registered",
      "unregister",
      "registered",
    ]);
  });
});
