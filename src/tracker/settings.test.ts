import { describe, expect, it } from "vitest";
import { parseTracker } from "./parse";
import { findRow } from "./rows";
import {
  DEFAULT_FRESH_HOURS,
  isValidFreshHours,
  resolveDefaultStatus,
  resolveFreshHours,
  SEED_SETTINGS,
  SETTING_KEYS,
} from "./settings";
import { parseSettings, settingsTable } from "./tabs";
import type { LabelDef } from "./types";

const labels: LabelDef[] = [
  { label: "Saved", category: "" },
  { label: "Tech interview", category: "" },
];

describe("resolveDefaultStatus", () => {
  it("falls back to a Saved label when no default is stored", () => {
    expect(resolveDefaultStatus({ labels })).toEqual({ label: "Saved" });
    expect(
      resolveDefaultStatus({
        labels: [{ label: "saved", category: "" }],
        settings: {},
      }),
    ).toEqual({ label: "saved" });
  });
  it("no Saved label gives null", () => {
    expect(
      resolveDefaultStatus({
        labels: [{ label: "Offer", category: "" }],
        settings: {},
      }),
    ).toEqual({ label: null });
  });
  it("an empty default gives null without invalid", () => {
    const r = resolveDefaultStatus({ labels, settings: { defaultStatus: "" } });
    expect(r).toEqual({ label: null });
    expect(Object.hasOwn(r, "invalid")).toBe(false);
  });
  it("matches labels ignoring case and spacing", () => {
    expect(
      resolveDefaultStatus({
        labels,
        settings: { defaultStatus: "tech INTERVIEW" },
      }),
    ).toEqual({ label: "Tech interview" });
  });
  it("an unknown default is reported invalid", () => {
    expect(
      resolveDefaultStatus({ labels, settings: { defaultStatus: "Nope" } }),
    ).toEqual({ label: null, invalid: "Nope" });
  });
  it("a null schema gives null", () => {
    expect(resolveDefaultStatus(null)).toEqual({ label: null });
  });
});

describe("resolveFreshHours", () => {
  it("defaults to 12 when absent", () => {
    expect(resolveFreshHours({ settings: {} })).toEqual({ hours: 12 });
    expect(resolveFreshHours({ settings: { freshHours: "" } })).toEqual({
      hours: 12,
    });
    expect(resolveFreshHours(null)).toEqual({ hours: 12 });
  });
  it("accepts valid values", () => {
    for (const v of ["24", "1", "168"]) {
      expect(resolveFreshHours({ settings: { freshHours: v } })).toEqual({
        hours: Number(v),
      });
    }
  });
  it("invalid values fall back to 12 and are reported", () => {
    for (const v of ["0", "169", "12.0", "abc", "-3", "+5", "1e2"]) {
      expect(resolveFreshHours({ settings: { freshHours: v } })).toEqual({
        hours: 12,
        invalid: v,
      });
    }
  });
  it("an empty value has no invalid flag", () => {
    const r = resolveFreshHours({ settings: { freshHours: "" } });
    expect(Object.hasOwn(r, "invalid")).toBe(false);
  });
});

describe("setting constants", () => {
  it("keys are the Settings tab row names", () => {
    expect(SETTING_KEYS).toEqual({
      defaultStatus: "Default status",
      freshHours: "Fresh posts window (hours)",
    });
  });
  it("seed and default", () => {
    expect(SEED_SETTINGS).toEqual({ defaultStatus: "Saved", freshHours: "12" });
    expect(DEFAULT_FRESH_HOURS).toBe(12);
    expect(settingsTable({ statusMode: "single", ...SEED_SETTINGS })).toEqual([
      ["Key", "Value"],
      ["Status mode", "Single"],
      ["Default status", "Saved"],
      ["Fresh posts window (hours)", "12"],
    ]);
  });
  it("isValidFreshHours accepts 1..168 whole numbers only", () => {
    expect(["1", "12", "168", "0012"].map(isValidFreshHours)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(
      ["0", "169", "12.0", "abc", "-3", "", " 12"].map(isValidFreshHours),
    ).toEqual([false, false, false, false, false, false, false]);
  });
});

describe("parseSettings", () => {
  it("reads the new keys as trimmed raw text", () => {
    expect(
      parseSettings([
        ["Key", "Value"],
        ["Fresh posts window (hours)", 12],
      ]),
    ).toStrictEqual({ statusMode: "single", freshHours: "12" });
    expect(
      parseSettings([
        ["KEY", "value"],
        ["default   status", " Saved "],
        ["FRESH POSTS WINDOW (HOURS)", "  24 "],
      ]),
    ).toStrictEqual({
      statusMode: "single",
      defaultStatus: "Saved",
      freshHours: "24",
    });
  });
  it("omits keys whose rows are missing", () => {
    expect(parseSettings([])).toStrictEqual({ statusMode: "single" });
    expect(
      parseSettings([
        ["Key", "Value"],
        ["Status mode", "history"],
      ]),
    ).toStrictEqual({ statusMode: "history" });
  });
});

describe("settingsTable", () => {
  it("writes rows in order, omitting undefined values", () => {
    expect(
      settingsTable({
        statusMode: "single",
        defaultStatus: "Saved",
        freshHours: "12",
        formattingVersion: "v1",
      }),
    ).toStrictEqual([
      ["Key", "Value"],
      ["Status mode", "Single"],
      ["Default status", "Saved"],
      ["Fresh posts window (hours)", "12"],
      ["Formatting version", "v1"],
    ]);
    expect(settingsTable({ statusMode: "history" })).toStrictEqual([
      ["Key", "Value"],
      ["Status mode", "History"],
    ]);
  });
});

describe("parseTracker settings", () => {
  it("always sets schema.settings as plain JSON", () => {
    const bare = parseTracker({
      main: [
        ["Company", "Title"],
        ["A", "B"],
      ],
    });
    expect(bare.schema.settings).toStrictEqual({});
    const withValues = parseTracker({
      main: [
        ["Company", "Title"],
        ["A", "B"],
      ],
      settings: [
        ["Key", "Value"],
        ["Default status", "Saved"],
        ["Fresh posts window (hours)", "24"],
      ],
    });
    expect(withValues.schema.settings).toStrictEqual({
      defaultStatus: "Saved",
      freshHours: "24",
    });
    // The whole schema is plain JSON: no undefined-valued keys anywhere.
    expect(JSON.parse(JSON.stringify(withValues.schema))).toStrictEqual(
      withValues.schema,
    );
    expect(JSON.parse(JSON.stringify(bare.schema))).toStrictEqual(bare.schema);
  });
});

describe("findRow", () => {
  interface R {
    company: string;
    title: string;
    addedOn?: string;
  }
  const rows: R[] = [
    { company: "Acme", title: "Dev", addedOn: "2026-01-01" },
    { company: "ACME", title: "", addedOn: "2026-05-05" },
    { company: "acme ", title: "  Dev ", addedOn: "2026-02-02" },
  ];
  it("matches case- and space-insensitively", () => {
    expect(findRow(rows, " acme ", "dEv ")?.addedOn).toBe("2026-02-02");
  });
  it("an empty title matches only an empty title", () => {
    expect(findRow(rows, "ACME", "")?.addedOn).toBe("2026-05-05");
    // A whitespace-only title counts as empty.
    expect(findRow(rows, "ACME", "  ")?.addedOn).toBe("2026-05-05");
    expect(findRow(rows, "Other", "")).toBeUndefined();
  });
  it("the latest addedOn wins; undated is oldest; ties keep the first", () => {
    const dated: R[] = [
      { company: "X", title: "T" },
      { company: "X", title: "T", addedOn: "2026-01-01" },
      { company: "X", title: "T", addedOn: "2026-03-03" },
      { company: "X", title: "T", addedOn: "2026-02-02" },
    ];
    expect(findRow(dated, "X", "T")?.addedOn).toBe("2026-03-03");
    const tied: R[] = [
      { company: "Y", title: "Y", addedOn: "2026-01-01" },
      { company: "Y", title: "Y", addedOn: "2026-01-01" },
    ];
    expect(findRow(tied, "Y", "Y")).toBe(tied[0]);
    const undated: R[] = [
      { company: "Z", title: "Z" },
      { company: "Z", title: "Z" },
    ];
    expect(findRow(undated, "Z", "Z")).toBe(undated[0]);
  });
});
