import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES } from "./categories";
import { parseTracker } from "./parse";
import { findRow } from "./rows";
import {
  DEFAULT_FRESH_HOURS,
  DEFAULT_STALE_DAYS,
  isValidFreshHours,
  isValidSiteSetting,
  formatList,
  isValidStaleDays,
  parseList,
  resolveBoardColumns,
  resolveDefaultStatus,
  resolveFreshHours,
  resolveSiteSetting,
  resolveStaleDays,
  SEED_SETTINGS,
  SETTING_KEYS,
  STALE_CHOICES,
} from "./settings";
import { parseSettings, settingsTable } from "./tabs";
import type { CategoryDef, LabelDef } from "./types";

const labels: LabelDef[] = [
  { label: "Saved", category: "" },
  { label: "Tech interview", category: "" },
];

const cat = (name: string): CategoryDef => ({ name, color: null, meaning: "" });
// A custom Categories order: shows that where unlisted categories go is
// driven by the Categories order, not by the seed list's order.
const customOrder = ["Saved", "Applied", "In progress", "Offer", "Closed"].map(
  cat,
);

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

describe("resolveBoardColumns", () => {
  it("a missing row resolves the seed list", () => {
    expect(
      resolveBoardColumns({ categories: [...SEED_CATEGORIES], settings: {} }),
    ).toEqual(["Saved", "Applied", "In progress", "Offer", "Closed"]);
  });
  it("lists a category with a comma first when quoted", () => {
    expect(
      resolveBoardColumns({
        categories: [cat("Saved"), cat("Rejected, ghosted"), cat("Offer")],
        settings: { boardColumns: '"Rejected, ghosted", Saved' },
      }),
    ).toEqual(["Rejected, ghosted", "Offer", "Saved"]);
  });
  it("an empty value gives Categories order", () => {
    expect(
      resolveBoardColumns({
        categories: [...SEED_CATEGORIES],
        settings: { boardColumns: "" },
      }),
    ).toEqual(SEED_CATEGORIES.map((c) => c.name));
  });
  it("unlisted categories follow the sheet's Categories order", () => {
    expect(
      resolveBoardColumns({
        categories: [...SEED_CATEGORIES],
        settings: { boardColumns: "closed, SAVED" },
      }),
    ).toEqual(["Closed", "Offer", "Applied", "In progress", "Saved"]);
  });
  it("a custom Categories order drives where unlisted ones go", () => {
    expect(
      resolveBoardColumns({
        categories: customOrder,
        settings: { boardColumns: "closed, SAVED" },
      }),
    ).toEqual(["Closed", "Applied", "In progress", "Offer", "Saved"]);
  });
  it("drops unknown and repeated names", () => {
    expect(
      resolveBoardColumns({
        categories: [...SEED_CATEGORIES],
        settings: { boardColumns: "Nope, saved, SAVED, closed" },
      }),
    ).toEqual(["Saved", "Offer", "Applied", "In progress", "Closed"]);
  });
  it("no listed category at all gives Categories order", () => {
    expect(
      resolveBoardColumns({
        categories: [...SEED_CATEGORIES],
        settings: { boardColumns: "Nope" },
      }),
    ).toEqual(SEED_CATEGORIES.map((c) => c.name));
  });
  it("seed names that are not categories drop like unknown names", () => {
    expect(
      resolveBoardColumns({
        categories: [cat("Saved"), cat("Closed")],
        settings: {},
      }),
    ).toEqual(["Saved", "Closed"]);
  });
});

describe("resolveStaleDays", () => {
  it("defaults to 14 when absent or empty", () => {
    expect(resolveStaleDays({ settings: {} })).toEqual({ days: 14 });
    expect(resolveStaleDays({ settings: { staleDays: "" } })).toEqual({
      days: 14,
    });
    expect(resolveStaleDays(null)).toEqual({ days: 14 });
  });
  it("accepts whole numbers 1..365", () => {
    for (const v of ["1", "10", "365"]) {
      expect(resolveStaleDays({ settings: { staleDays: v } })).toEqual({
        days: Number(v),
      });
    }
  });
  it("invalid values fall back to 14 and are reported", () => {
    for (const v of ["0", "366", "1.5", "abc"]) {
      expect(resolveStaleDays({ settings: { staleDays: v } })).toEqual({
        days: 14,
        invalid: v,
      });
    }
  });
});

describe("resolveSiteSetting", () => {
  it("a null schema, a missing row and an empty value are unset", () => {
    expect(resolveSiteSetting(null, "linkedinPages")).toEqual({ value: null });
    expect(resolveSiteSetting({ settings: {} }, "linkedinPages")).toEqual({
      value: null,
    });
    expect(
      resolveSiteSetting({ settings: { linkedinPages: "" } }, "linkedinPages"),
    ).toEqual({ value: null });
    const r = resolveSiteSetting(
      { settings: { linkedinPages: "" } },
      "linkedinPages",
    );
    expect(Object.hasOwn(r, "invalid")).toBe(false);
  });
  it("reads on/off in any case, trimming spaces", () => {
    expect(
      resolveSiteSetting(
        { settings: { linkedinPages: "on" } },
        "linkedinPages",
      ),
    ).toEqual({ value: "On" });
    expect(
      resolveSiteSetting(
        { settings: { linkedinPages: " OFF " } },
        "linkedinPages",
      ),
    ).toEqual({ value: "Off" });
    expect(
      resolveSiteSetting(
        { settings: { linkedinPages: "Off" } },
        "linkedinPages",
      ),
    ).toEqual({ value: "Off" });
  });
  it("other text falls back to Off and is reported invalid", () => {
    expect(
      resolveSiteSetting(
        { settings: { linkedinPages: "yes" } },
        "linkedinPages",
      ),
    ).toEqual({ value: "Off", invalid: "yes" });
    expect(
      resolveSiteSetting(
        { settings: { linkedinPages: "maybe" } },
        "linkedinPages",
      ),
    ).toEqual({ value: "Off", invalid: "maybe" });
  });
});

describe("parseList / formatList", () => {
  it("takes a quoted part whole", () => {
    expect(parseList('Applied, "Rejected, ghosted", Offer')).toEqual([
      "Applied",
      "Rejected, ghosted",
      "Offer",
    ]);
  });
  it("trims parts and drops empty ones", () => {
    expect(parseList("a,, b ")).toEqual(["a", "b"]);
    expect(parseList("")).toEqual([]);
  });
  it('reads "" inside quotes as a literal quote', () => {
    expect(parseList('"Say ""hi"""')).toEqual(['Say "hi"']);
  });
  it("an unclosed quote takes the rest of the text", () => {
    expect(parseList('a, "b, c')).toEqual(["a", "b, c"]);
  });
  it("round-trips names with commas, quotes and edge spaces", () => {
    const names = ["A", "B, c", 'Say "hi"', " lead", "trail "];
    expect(formatList(names)).toBe(
      'A, "B, c", "Say ""hi""", " lead", "trail "',
    );
    expect(parseList(formatList(names))).toEqual(names);
  });
});

describe("setting constants", () => {
  it("seed board columns are seed categories; seed stale days is the default", () => {
    const names = SEED_CATEGORIES.map((c) => c.name);
    for (const n of parseList(SEED_SETTINGS.boardColumns))
      expect(names).toContain(n);
    expect(SEED_SETTINGS.staleDays).toBe(String(DEFAULT_STALE_DAYS));
  });
  it("keys are the Settings tab row names", () => {
    expect(SETTING_KEYS).toEqual({
      defaultStatus: "Default status",
      freshHours: "Fresh posts window (hours)",
      boardColumns: "Board columns",
      staleDays: "Stale after (days)",
      linkedinPages: "LinkedIn page changes",
    });
  });
  it("seed and default", () => {
    expect(SEED_SETTINGS).toEqual({
      defaultStatus: "Saved",
      freshHours: "12",
      boardColumns: "Saved, Applied, In progress, Offer, Closed",
      staleDays: "14",
    });
    expect(DEFAULT_FRESH_HOURS).toBe(12);
    expect(DEFAULT_STALE_DAYS).toBe(14);
    expect(STALE_CHOICES).toEqual([7, 14, 21, 30, 60]);
    expect(settingsTable({ statusMode: "single", ...SEED_SETTINGS })).toEqual([
      ["Key", "Value"],
      ["Status mode", "Single"],
      ["Default status", "Saved"],
      ["Fresh posts window (hours)", "12"],
      ["Board columns", "Saved, Applied, In progress, Offer, Closed"],
      ["Stale after (days)", "14"],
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
  it("isValidSiteSetting accepts on/off in any case only", () => {
    expect(["on", "OFF", " Off ", "oN"].map(isValidSiteSetting)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(
      ["yes", "no", "1", "0", "", "  ", "onions"].map(isValidSiteSetting),
    ).toEqual([false, false, false, false, false, false, false]);
  });
  it("isValidStaleDays accepts 1..365 whole numbers only", () => {
    expect(["1", "14", "365", "0014"].map(isValidStaleDays)).toEqual([
      true,
      true,
      true,
      true,
    ]);
    expect(
      ["0", "366", "1.5", "abc", "-3", "", " 12"].map(isValidStaleDays),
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
  it("reads the board rows as trimmed raw text", () => {
    expect(
      parseSettings([
        ["Key", "Value"],
        ["board   columns", " Saved, Closed "],
        ["STALE AFTER (DAYS)", " 21 "],
      ]),
    ).toStrictEqual({
      statusMode: "single",
      boardColumns: "Saved, Closed",
      staleDays: "21",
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
    expect(
      settingsTable({
        statusMode: "single",
        defaultStatus: "Saved",
        freshHours: "12",
        boardColumns: "Saved, Closed",
        staleDays: "21",
        formattingVersion: "v1",
      }),
    ).toStrictEqual([
      ["Key", "Value"],
      ["Status mode", "Single"],
      ["Default status", "Saved"],
      ["Fresh posts window (hours)", "12"],
      ["Board columns", "Saved, Closed"],
      ["Stale after (days)", "21"],
      ["Formatting version", "v1"],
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
