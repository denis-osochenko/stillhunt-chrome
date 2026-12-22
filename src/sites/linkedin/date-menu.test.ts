import { describe, expect, it } from "vitest";
import { dateMenuPage, dateRow, RESULTS_URL } from "@@/test/helpers/date-menu";
import { loadFixture } from "@@/test/helpers/dom";
import { must } from "@@/test/helpers/must";
import { findDateMenu } from "./date-menu";

describe("findDateMenu", () => {
  it("lists LinkedIn's own choices and the ones to add", () => {
    const doc = dateMenuPage();
    const menu = must(findDateMenu(doc, RESULTS_URL));
    expect(menu.options.map((o) => o.label)).toEqual([
      "Past month",
      "Past week",
      "Past 24 hours",
    ]);
    expect(menu.options[1]?.row).toBe(dateRow(doc, "Past week"));
    expect(
      menu.choices.map((c) => [
        c.label,
        new URL(c.url).searchParams.get("f_TPR"),
      ]),
    ).toEqual([
      ["Past 3 days", "r259200"],
      ["Past 2 days", "r172800"],
    ]);
  });

  it("puts the new choices before Past 24 hours", () => {
    const doc = dateMenuPage("Past week");
    expect(must(findDateMenu(doc, RESULTS_URL)).before).toBe(
      dateRow(doc, "Past 24 hours"),
    );
  });

  it("puts them last when LinkedIn moved a ticked Past 24 hours to the top", () => {
    const doc = dateMenuPage("Past 24 hours");
    expect(must(findDateMenu(doc, RESULTS_URL)).before).toBeNull();
  });

  it("is null while the dropdown is closed", () => {
    expect(findDateMenu(loadFixture(), RESULTS_URL)).toBeNull();
  });

  it("is null on another page", () => {
    expect(
      findDateMenu(dateMenuPage(), "https://www.linkedin.com/jobs/search/"),
    ).toBeNull();
  });

  it("is null for radios outside a dropdown", () => {
    const doc = dateMenuPage();
    must(doc.querySelector("[popover]")).removeAttribute("popover");
    expect(findDateMenu(doc, RESULTS_URL)).toBeNull();
  });

  it("is null when Past 24 hours stands alone", () => {
    const doc = dateMenuPage();
    dateRow(doc, "Past week").remove();
    dateRow(doc, "Past month").remove();
    expect(findDateMenu(doc, RESULTS_URL)).toBeNull();
  });
});
