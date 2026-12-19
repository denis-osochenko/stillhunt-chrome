import { describe, expect, it } from "vitest";
import { SITES, scriptId, siteById } from "./catalog";
import { ADAPTERS } from "./registry";

function originHost(origin: string): string {
  return origin.replace(/^[a-z*]+:\/\//, "").replace(/\/.*$/, "");
}

function originMatches(origin: string, host: string): boolean {
  const o = originHost(origin);
  if (o.startsWith("*."))
    return host.endsWith(o.slice(1)) || host === o.slice(2);
  return o === host;
}

describe("site catalog", () => {
  it("has an adapter with the same id for every entry", () => {
    for (const s of SITES) {
      expect(ADAPTERS.some((a) => a.id === s.id)).toBe(true);
    }
  });

  it("covers every adapter host pattern with an origin", () => {
    for (const s of SITES) {
      const adapter = ADAPTERS.find((a) => a.id === s.id);
      for (const p of adapter?.hostPatterns ?? []) {
        const host = p.startsWith("*.") ? p.slice(2) : p;
        expect(s.origins.some((o) => originMatches(o, host))).toBe(true);
      }
    }
  });

  it("has unique ids", () => {
    const ids = SITES.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it("looks sites up by id", () => {
    expect(siteById("nope")).toBeNull();
    expect(siteById("linkedin")?.name).toBe("LinkedIn");
  });

  it("builds the script id", () => {
    const li = siteById("linkedin");
    expect(li && scriptId(li)).toBe("site:linkedin");
  });
});
