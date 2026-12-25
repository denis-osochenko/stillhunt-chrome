import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES } from "./categories";
import { SEED_LABELS } from "./labels";
import {
  MAIN_TITLE,
  parseSettings,
  parseStatuses,
  SETTINGS_TITLE,
  settingsTable,
  STATUSES_TITLE,
  statusesTable,
  type ParsedSettings,
} from "./tabs";
import type { CategoryDef } from "./types";

const cats: CategoryDef[] = [
  { name: "In progress", color: null, meaning: "" },
  { name: "Offer", color: null, meaning: "" },
];

describe("inner spaces", () => {
  it("labels differing only in inner spaces are one label in Statuses", () => {
    const out = parseStatuses(
      [["Label"], ["Phone  screen", "A"], ["phone screen", "A"]],
      [{ name: "A", color: null, meaning: "" }],
    );
    expect(out.map((l) => l.label)).toEqual(["Phone  screen"]);
  });
  it("a category matches its label's category ignoring inner spaces", () => {
    const out = parseStatuses(
      [["Label"], ["X", "In\u00A0 \tprogress"]],
      [{ name: "In progress", color: null, meaning: "" }],
    );
    expect(out[0]?.category).toBe("In progress");
  });
});

describe("tabs", () => {
  it("statusesTable keeps the given order", () => {
    const t = statusesTable(SEED_LABELS);
    expect(t[0]).toEqual(["Label", "Category"]);
    expect(
      statusesTable([
        { label: "B", category: "" },
        { label: "A", category: "Offer" },
      ]).slice(1),
    ).toEqual([
      ["B", ""],
      ["A", "Offer"],
    ]);
  });
  it("round-trips the seed", () => {
    expect(parseStatuses(statusesTable(SEED_LABELS), SEED_CATEGORIES)).toEqual(
      SEED_LABELS,
    );
  });
  it("ignores a legacy Color column", () => {
    expect(
      parseStatuses(
        [
          ["Label", "Category", "Color"],
          ["Phone call", "Offer", "#ABCDEF"],
        ],
        cats,
      ),
    ).toEqual([{ label: "Phone call", category: "Offer" }]);
  });
  it("unknown category gives none; empty and duplicate labels skipped; no predefined merge", () => {
    expect(
      parseStatuses(
        [
          ["Label", "Category"],
          ["Foo", "bogus"],
          ["applied", "Offer"],
          ["", "Offer"],
        ],
        cats,
      ),
    ).toEqual([
      { label: "Foo", category: "" },
      { label: "applied", category: "Offer" },
    ]);
  });
  it("category names match ignoring case and spaces", () => {
    expect(
      parseStatuses(
        [
          ["Label", "Category"],
          ["Rejected", "in  PROGRESS"],
        ],
        cats,
      ),
    ).toEqual([{ label: "Rejected", category: "In progress" }]);
  });
  it("a numeric category cell gives none when no category is named that number", () => {
    expect(
      parseStatuses(
        [
          ["Label", "Category"],
          ["Phone", 5],
        ],
        cats,
      ),
    ).toEqual([{ label: "Phone", category: "" }]);
  });
  it("the same label twice keeps only the first row with its category", () => {
    expect(
      parseStatuses(
        [
          ["Label", "Category"],
          ["Phone", "Offer"],
          ["phone", "In progress"],
        ],
        cats,
      ),
    ).toEqual([{ label: "Phone", category: "Offer" }]);
  });
  it("skips labels with a separator or line break", () => {
    expect(
      parseStatuses(
        [
          ["Label", "Category"],
          ["A,B", "Offer"],
          ["Fine", "Offer"],
        ],
        cats,
      ).map((l) => l.label),
    ).toEqual(["Fine"]);
  });
  it("settings", () => {
    expect(parseSettings([])).toEqual({ statusMode: "single" });
    expect(
      parseSettings([
        ["Key", "Value"],
        ["status mode", "history"],
        ["Formatting version", "abc"],
      ]),
    ).toEqual({
      statusMode: "history",
      formattingVersion: "abc",
    });
    expect(settingsTable({ statusMode: "history" })).toEqual([
      ["Key", "Value"],
      ["Status mode", "History"],
    ]);
    expect(
      settingsTable({ statusMode: "single", formattingVersion: "v" }),
    ).toEqual([
      ["Key", "Value"],
      ["Status mode", "Single"],
      ["Formatting version", "v"],
    ]);
  });
  it("settings keys match ignoring case and extra spaces", () => {
    expect(
      parseSettings([
        ["Key", "Value"],
        ["  board  COLUMNS ", "Saved, Offer"],
        ["STALE AFTER (DAYS)", "21"],
      ]),
    ).toEqual({
      statusMode: "single",
      boardColumns: "Saved, Offer",
      staleDays: "21",
    });
  });
  it("reads the LinkedIn page changes row as trimmed raw text", () => {
    expect(
      parseSettings([
        ["Key", "Value"],
        ["LinkedIn page changes", "On"],
      ]),
    ).toEqual({ statusMode: "single", linkedinPages: "On" });
    expect(
      parseSettings([
        ["Key", "Value"],
        ["LINKEDIN   PAGE CHANGES", " off "],
      ]),
    ).toEqual({ statusMode: "single", linkedinPages: "off" });
    expect(
      parseSettings([
        ["Key", "Value"],
        ["LinkedIn page changes", ""],
      ]),
    ).toEqual({ statusMode: "single", linkedinPages: "" });
  });
  it("writes the LinkedIn page changes row after the other settings", () => {
    expect(
      settingsTable({
        statusMode: "single",
        freshHours: "12",
        staleDays: "14",
        linkedinPages: "On",
      }),
    ).toEqual([
      ["Key", "Value"],
      ["Status mode", "Single"],
      ["Fresh posts window (hours)", "12"],
      ["Stale after (days)", "14"],
      ["LinkedIn page changes", "On"],
    ]);
    expect(
      parseSettings(
        settingsTable({ statusMode: "single", linkedinPages: "Off" }),
      ),
    ).toStrictEqual({ statusMode: "single", linkedinPages: "Off" });
  });
  it("the same settings key twice keeps the last row, existing keys included", () => {
    expect(
      parseSettings([
        ["Key", "Value"],
        ["Default status", "Saved"],
        ["default  status", "Applied"],
        ["Board columns", "Saved"],
        ["board columns", "Offer"],
      ]),
    ).toEqual({
      statusMode: "single",
      defaultStatus: "Applied",
      boardColumns: "Offer",
    });
  });
  it("settings round trip with the board rows", () => {
    const s: ParsedSettings = {
      statusMode: "single",
      defaultStatus: "Saved",
      freshHours: "12",
      boardColumns: "Saved, Applied, In progress, Offer, Closed",
      staleDays: "14",
    };
    expect(parseSettings(settingsTable(s))).toStrictEqual(s);
    expect(settingsTable(s).map((r) => r[0])).toEqual([
      "Key",
      "Status mode",
      "Default status",
      "Fresh posts window (hours)",
      "Board columns",
      "Stale after (days)",
    ]);
  });
});

describe("tab titles", () => {
  it("names the main, Statuses and Settings tabs", () => {
    expect([MAIN_TITLE, STATUSES_TITLE, SETTINGS_TITLE]).toEqual([
      "Tracker",
      "Statuses",
      "Settings",
    ]);
  });
});
