import { describe, expect, it } from "vitest";
import type { Cell } from "@/tracker/parse";
import { categoriesOf, documentOf, findTabs, lastJobRow } from "./document";
import { Workbook } from "./ooxml/workbook";

function book(...titles: string[]): Workbook {
  const wb = Workbook.blank();
  for (const title of titles) wb.addSheet(title);
  return wb;
}

describe("findTabs", () => {
  it("takes the tab named Tracker in any case, and the side tabs by name", () => {
    const tabs = findTabs(book("Notes", "TRACKER", "statuses", "Settings"));
    expect(tabs.main.title).toBe("TRACKER");
    expect(tabs.statuses?.title).toBe("statuses");
    expect(tabs.settings?.title).toBe("Settings");
    expect(tabs.categories).toBeUndefined();
  });

  it("falls back to the first tab, which then is no side tab", () => {
    const tabs = findTabs(book("Settings", "Jobs"));
    expect(tabs.main.title).toBe("Settings");
    expect(tabs.settings).toBeUndefined();
  });

  it("calls a workbook without a sheet unreadable", () => {
    expect(() => findTabs(book())).toThrow(
      expect.objectContaining({ problem: { kind: "unreadable" } }) as Error,
    );
  });
});

describe("documentOf", () => {
  it("reads category colours from the fills, whatever the cell says", () => {
    const wb = book("Tracker", "Categories");
    const { categories } = findTabs(wb);
    categories?.set(1, 0, "Category");
    categories?.set(2, 0, "Offer");
    categories?.set(2, 1, "green");
    categories?.setStyle(2, 1, { fill: "#B6D7A8" });
    categories?.set(3, 0, "Applied");
    expect(categoriesOf(categories)).toEqual([
      ["Category"],
      ["Offer", "#B6D7A8"],
      ["Applied", ""],
    ]);
  });

  it("marks numbers and yes/no cells of the user's columns with their shown text", () => {
    const wb = book("Tracker");
    const { main } = findTabs(wb);
    ["Company", "Title", "Rate", "Remote"].forEach((h, c) => main.set(1, c, h));
    main.set(2, 0, "Acme");
    main.set(2, 2, 0.5, { numberFormat: "0%" });
    main.set(2, 3, true);
    const { typed } = documentOf(findTabs(wb));
    expect([...(typed ?? [])]).toEqual([
      ["1:2", "50%"],
      ["1:3", "TRUE"],
    ]);
  });
});

describe("lastJobRow", () => {
  const header: Cell[] = ["Company", "Title", "Status", "Updated on", "Notes"];
  it.each([
    ["no rows", [], 1],
    ["a job", [["Acme", "Engineer"]], 2],
    [
      "a total below",
      [
        ["Acme", "Engineer"],
        ["Total", null, null],
      ],
      2,
    ],
    ["a company above a job", [["Acme"], ["Bolt", "Engineer"]], 3],
    ["a status alone", [["Acme"], [null, null, "Applied"]], 3],
    ["a date alone", [["Acme"], [null, null, null, 46000]], 3],
    [
      "a note below",
      [["Acme", "Engineer"], [], [null, null, null, null, "sum"]],
      2,
    ],
  ] as [string, Cell[][], number][])("%s", (_, rows, expected) => {
    expect(lastJobRow([header, ...rows])).toBe(expected);
  });
});
