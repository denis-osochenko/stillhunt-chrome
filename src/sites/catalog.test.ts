import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import {
  SITES,
  type SiteEntry,
  scriptId,
  siteById,
  siteNames,
} from "./catalog";
import { ADAPTERS } from "./registry";

describe("site catalog", () => {
  it("has an adapter with the same id for every entry", () => {
    for (const s of SITES) {
      expect(ADAPTERS.some((a) => a.id === s.id)).toBe(true);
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

  it("joins site names in prose", () => {
    const entry = (name: string): SiteEntry => ({
      ...must(SITES[0]),
      name,
    });
    const [a, b, c] = [entry("A"), entry("B"), entry("C")];
    expect(siteNames([])).toBe("");
    expect(siteNames([a])).toBe("A");
    expect(siteNames([a, b])).toBe("A and B");
    expect(siteNames([a, b, c])).toBe("A, B and C");
    expect(siteNames()).toBe("LinkedIn");
  });
});
