import { describe, expect, it } from "vitest";
import { findTab, pickMain, sideTabs } from "./tabs";

const tabs = (...titles: string[]) => titles.map((title) => ({ title }));

describe("tabs", () => {
  it("the main tab is Tracker in any case, else the first", () => {
    expect(pickMain(tabs("Notes", " TRACKER "))?.title).toBe(" TRACKER ");
    expect(pickMain(tabs("Notes", "Other"))?.title).toBe("Notes");
    expect(pickMain(tabs())).toBeUndefined();
  });

  it("finds a tab ignoring case and surrounding spaces", () => {
    expect(findTab(tabs("A", "statuses "), "Statuses")?.title).toBe(
      "statuses ",
    );
    expect(findTab(tabs("A"), "Statuses")).toBeUndefined();
  });

  it("lists the side tabs that exist and never the main tab", () => {
    const all = tabs("Settings", "categories", "Extra");
    const main = pickMain(all) as { title: string };
    expect(main.title).toBe("Settings");
    expect(sideTabs(all, main)).toEqual({
      categories: { title: "categories" },
    });
  });
});
