import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import { toneFromColour } from "@/tracker/tone";
import { checkName, listStatuses, REFUSAL } from "./options";
import type { StatusQuery, StatusRow } from "./options";

const seedSchema = (): StatusQuery["schema"] => ({
  labels: [...SEED_LABELS],
  categories: [...SEED_CATEGORIES],
  settings: { ...SEED_SETTINGS },
});

const query = (over: Partial<StatusQuery> = {}): StatusQuery => ({
  schema: seedSchema(),
  extras: [],
  current: "",
  text: "",
  none: false,
  ...over,
});

type AddRow = Extract<StatusRow, { kind: "add" }>;
type MatchRow = Exclude<StatusRow, { kind: "add" }>;

const statusRowsOf = (rows: readonly StatusRow[]): MatchRow[] =>
  rows.filter((row): row is MatchRow => row.kind !== "add");

const addRowsOf = (rows: readonly StatusRow[]): AddRow[] =>
  rows.filter((row): row is AddRow => row.kind === "add");

describe("listStatuses", () => {
  it("lists every label in board-column group order, marks the current one and starts on it", () => {
    const result = listStatuses(query({ current: "Offer" }));
    expect(result.rows.map((row) => row.label)).toEqual([
      "Saved",
      "Applied",
      "Contacted by Recruiter",
      "Recruiter screen",
      "HR screening",
      "Tech interview",
      "Take-home",
      "Final interview",
      "References",
      "Offer",
      "Accepted",
      "Rejected",
      "Withdrawn",
      "No response",
      "Offer declined",
      "Position closed",
    ]);
    expect(statusRowsOf(result.rows).map((row) => row.group)).toEqual([
      "Saved",
      "Applied",
      "Applied",
      "In progress",
      "In progress",
      "In progress",
      "In progress",
      "In progress",
      "In progress",
      "Offer",
      "Offer",
      "Closed",
      "Closed",
      "Closed",
      "Closed",
      "Closed",
    ]);
    expect(
      statusRowsOf(result.rows).find((row) => row.label === "Offer")?.current,
    ).toBe(true);
    expect(result.rows[result.start]?.label).toBe("Offer");
    expect(statusRowsOf(result.rows)).toHaveLength(16);
    expect(result.heading).toBeNull();
    expect(result.refusal).toBeNull();
  });

  it("takes a row's tone from its category colour and null when it has no colour", () => {
    const result = listStatuses(query());
    expect(result.rows.find((row) => row.label === "Offer")?.tone).toEqual(
      toneFromColour("#B6D7A8"),
    );
    expect(result.rows.find((row) => row.label === "Applied")?.tone).toBeNull();
  });

  it("keys rows by the folded label or category", () => {
    const result = listStatuses(
      query({ text: "Bar", extras: [{ label: "Bar", category: "" }] }),
    );
    expect(result.rows.find((row) => row.label === "Bar")?.id).toBe("s:bar");
    expect(addRowsOf(result.rows)[0]?.id).toBe("a:saved");
  });

  it("finds 'Tech interview' for 'tech-int' with a hit over the matched part", () => {
    const result = listStatuses(query({ text: "tech-int" }));
    const found = statusRowsOf(result.rows);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      kind: "status",
      label: "Tech interview",
      hit: [0, 8],
    });
    expect(statusRowsOf(result.rows)).toHaveLength(1);
  });

  it("counts every match and offers one add row per category for a new name", () => {
    const result = listStatuses(query({ text: "interview" }));
    expect(statusRowsOf(result.rows)).toHaveLength(2);
    expect(result.heading).toBe("Or add “interview” as a new status under");
    expect(addRowsOf(result.rows).map((row) => row.category)).toEqual([
      "Saved",
      "Applied",
      "In progress",
      "Offer",
      "Closed",
    ]);
  });

  it("starts on the In progress add row when nothing matches", () => {
    const result = listStatuses(query({ text: "Phone screen" }));
    expect(statusRowsOf(result.rows)).toHaveLength(0);
    expect(addRowsOf(result.rows)).toHaveLength(5);
    expect(result.heading).toBe("Add “Phone screen” as a new status under");
    expect(result.rows[result.start]).toMatchObject({
      kind: "add",
      category: "In progress",
    });
  });

  it("starts on the exact match, not the first row that contains the text", () => {
    const base = seedSchema();
    const schema = {
      ...base,
      labels: [{ label: "Pre-offer", category: "Offer" }, ...base.labels],
    };
    const result = listStatuses(query({ schema, text: "  OFFER " }));
    expect(addRowsOf(result.rows)).toHaveLength(0);
    const labels = result.rows.map((row) => row.label);
    expect(labels.indexOf("Pre-offer")).toBeLessThan(labels.indexOf("Offer"));
    expect(result.rows[result.start]?.label).toBe("Offer");
  });

  it("collapses whitespace in the typed name of an add row", () => {
    const result = listStatuses(query({ text: "  Phone   screen " }));
    const rows = addRowsOf(result.rows);
    expect(rows).toHaveLength(5);
    expect(rows.every((row) => row.label === "Phone screen")).toBe(true);
    expect(result.heading).toBe("Add “Phone screen” as a new status under");
  });

  it("lists an extra under its fallback category and still offers add rows", () => {
    const result = listStatuses(
      query({
        extras: [{ label: "Referred", category: "" }],
        text: "Referred",
      }),
    );
    const found = statusRowsOf(result.rows);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({
      kind: "status",
      label: "Referred",
      group: "In progress",
      current: false,
    });
    expect(addRowsOf(result.rows)).toHaveLength(5);
  });

  it("lists an extra under its own category, after the sheet's labels", () => {
    const result = listStatuses(
      query({ extras: [{ label: "Ghosted", category: "Applied" }] }),
    );
    expect(
      statusRowsOf(result.rows).filter((row) => row.group === "Applied"),
    ).toEqual([
      expect.objectContaining({ label: "Applied" }),
      expect.objectContaining({ label: "Contacted by Recruiter" }),
      expect.objectContaining({ label: "Ghosted" }),
    ]);
  });

  it("lists a current status that is in no label and marks it", () => {
    const result = listStatuses(query({ current: "Retired" }));
    expect(result.rows.find((row) => row.label === "Retired")).toMatchObject({
      kind: "status",
      current: true,
      group: "In progress",
    });
    expect(result.rows[result.start]?.label).toBe("Retired");
  });

  it("lists a status once, although it is an extra or the current one too", () => {
    const result = listStatuses(
      query({
        extras: [
          { label: "offer", category: "Closed" },
          { label: "Referred", category: "" },
          { label: "REFERRED", category: "Closed" },
        ],
        current: "referred",
      }),
    );
    expect(statusRowsOf(result.rows)).toHaveLength(17);
    expect(result.rows[result.start]).toMatchObject({
      label: "Referred",
      current: true,
    });
  });

  it("puts a status without a category last when there is no In progress", () => {
    const base = seedSchema();
    const schema = {
      ...base,
      categories: base.categories.filter((c) => c.name !== "In progress"),
    };
    const { rows } = listStatuses(query({ schema }));
    expect(statusRowsOf(rows).at(-1)).toMatchObject({
      group: "No category",
      tone: null,
    });
    expect(checkName(schema, "Take-home")).toMatchObject({ category: "" });
  });

  it("gives an add row the tone of its category", () => {
    const adds = addRowsOf(listStatuses(query({ text: "Foo" })).rows);
    expect(adds.find((row) => row.category === "Offer")?.tone).toEqual(
      toneFromColour("#B6D7A8"),
    );
  });

  it("lists a status once when a category is called No category", () => {
    const schema = {
      ...seedSchema(),
      labels: [{ label: "X", category: "No category" }],
      categories: [{ name: "No category", color: "", meaning: "" }],
    };
    expect(listStatuses(query({ schema })).rows).toHaveLength(1);
  });

  it("starts on a status called No status when exactly that is typed", () => {
    const schema = {
      ...seedSchema(),
      labels: [{ label: "No status", category: "Applied" }],
    };
    const list = listStatuses(query({ schema, none: true, text: "no STATUS" }));
    expect(list.rows[list.start]).toMatchObject({ kind: "status" });
  });

  it("offers the none row first and starts on it when nothing is chosen", () => {
    const result = listStatuses(query({ none: true }));
    expect(result.rows[0]).toMatchObject({
      kind: "none",
      id: "none",
      label: "No status",
      group: "",
      current: true,
    });
    expect(result.start).toBe(0);
  });

  it("starts on no row when the job has no status and No status is not offered", () => {
    const list = listStatuses(query({ current: "", none: false }));
    expect(list.rows.length).toBeGreaterThan(0);
    expect(list.start).toBe(-1);
  });

  it("finds the none row when it is typed", () => {
    const result = listStatuses(query({ none: true, text: "no st" }));
    expect(result.rows[0]).toMatchObject({ kind: "none", hit: [0, 5] });
    expect(statusRowsOf(result.rows)).toHaveLength(1);
  });

  it.each([
    ["s", "Saved"],
    ["no", "No status"],
    ["no st", "No status"],
  ])("starts %j on %j", (text, label) => {
    const result = listStatuses(query({ none: true, text }));
    expect(result.rows[0]?.kind).toBe("none");
    expect(result.rows[result.start]?.label).toBe(label);
  });

  it("starts on the In progress add row when only the middle of No status matches", () => {
    const result = listStatuses(query({ none: true, text: "sta" }));
    expect(result.rows[0]?.kind).toBe("none");
    expect(result.rows[result.start]).toMatchObject({
      kind: "add",
      category: "In progress",
    });
  });

  it("never lists the none row when it is not offered", () => {
    const result = listStatuses(query({ none: false, text: "no" }));
    expect(result.rows.some((row) => row.kind === "none")).toBe(false);
  });

  it("ignores accents when matching", () => {
    const base = seedSchema();
    const schema = {
      ...base,
      labels: [{ label: "Resume sent", category: "Applied" }, ...base.labels],
    };
    const result = listStatuses(query({ schema, text: "résumé" }));
    const found = statusRowsOf(result.rows);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ label: "Resume sent", hit: [0, 6] });
  });

  /** The labels and hits that a text finds in a list of just these labels. */
  const found = (labels: string[], text: string) => {
    const schema = {
      ...seedSchema(),
      labels: labels.map((label) => ({ label, category: "Applied" })),
    };
    return statusRowsOf(listStatuses(query({ schema, text })).rows).map((r) => [
      r.label,
      r.hit,
    ]);
  };

  it("keeps symbols in the comparison, so C++ does not find every c", () => {
    const labels = ["Contacted", "C++ test", "C# test", "🎉 Hired"];
    expect(found(labels, "C++")).toEqual([["C++ test", [0, 3]]]);
    expect(found(labels, "c#")).toEqual([["C# test", [0, 2]]]);
    expect(found(labels, "++")).toEqual([["C++ test", [1, 3]]]);
    expect(found(labels, "🎉")).toEqual([["🎉 Hired", [0, 2]]]);
    expect(found(labels, "🎉\u200B")).toEqual([["🎉 Hired", [0, 2]]]);
  });

  it("gives the hit as a place in the label as it is written", () => {
    expect(found(["🎉  Tech - interview"], "techint")).toEqual([
      ["🎉  Tech - interview", [4, 14]],
    ]);
    expect(found(["İİ 🎉"], "🎉")).toEqual([["İİ 🎉", [3, 5]]]);
    // An accent that is a character of its own belongs to its letter.
    expect(found(["Re\u0301sume\u0301 sent"], "resume")).toEqual([
      ["Re\u0301sume\u0301 sent", [0, 8]],
    ]);
  });

  it.each([
    ["！！", "!!"],
    ["!  !", "! !"],
    ["★\u200B★", "★★"],
    ["ΟΔΟΣ", "οδος"],
    ["...", "..."],
  ])("lists %j for %j, a status that exists", (label, text) => {
    const schema = { ...seedSchema(), labels: [{ label, category: "Offer" }] };
    const list = listStatuses(query({ schema, text }));
    expect(list.rows).toHaveLength(1);
    expect(list.rows[0]).toMatchObject({ kind: "status", label });
    expect(list.start).toBe(0);
    expect(checkName(schema, text).kind).toBe("exists");
  });

  it("finds a Greek name whichever sigma is typed", () => {
    expect(found(["Οδος"], "οδοσ")).toEqual([["Οδος", [0, 4]]]);
  });

  it("does not list every status for punctuation alone", () => {
    expect(found(["Applied", "On-site"], "-")).toEqual([["On-site", null]]);
  });

  it.each(["a,b", "a;b", "a\nb", "a\rb"])(
    "refuses %j with the refusal message and no rows",
    (text) => {
      expect(listStatuses(query({ text }))).toEqual({
        rows: [],
        start: -1,
        heading: null,
        refusal: REFUSAL,
      });
    },
  );

  it.each(["   ", "\u200B"])("counts %j as no text", (text) => {
    const result = listStatuses(query({ text, none: true, current: "Offer" }));
    expect(result.rows).toHaveLength(17);
    expect(statusRowsOf(result.rows)).toHaveLength(17);
    expect(result.heading).toBeNull();
    expect(statusRowsOf(result.rows).every((row) => row.hit === null)).toBe(
      true,
    );
    expect(result.rows[result.start]?.label).toBe("Offer");
  });

  it("offers one bare add row when the sheet has no categories", () => {
    const schema = {
      labels: [...SEED_LABELS],
      categories: [],
      settings: { ...SEED_SETTINGS },
    };
    const result = listStatuses(query({ schema, text: "Foo" }));
    const rows = addRowsOf(result.rows);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      kind: "add",
      id: "a:",
      label: "Foo",
      category: "",
      tone: null,
    });
    expect(result.heading).toBeNull();
    expect(result.start).toBe(0);
  });

  it("does not start on No status either when there is no In progress category", () => {
    const schema = {
      labels: [],
      categories: SEED_CATEGORIES.filter((c) => c.name !== "In progress"),
      settings: { ...SEED_SETTINGS },
    };
    const result = listStatuses(query({ schema, none: true, text: "status" }));
    expect(result.rows[0]?.kind).toBe("none");
    expect(result.rows[result.start]).toMatchObject({
      kind: "add",
      category: "Saved",
    });
  });

  it("starts on the first add row when there is no In progress category", () => {
    const schema = {
      labels: [...SEED_LABELS],
      categories: SEED_CATEGORIES.filter((c) => c.name !== "In progress"),
      settings: { ...SEED_SETTINGS },
    };
    const result = listStatuses(query({ schema, text: "Foo" }));
    expect(addRowsOf(result.rows).map((row) => row.category)).toEqual([
      "Saved",
      "Applied",
      "Offer",
      "Closed",
    ]);
    expect(result.rows[result.start]).toMatchObject({
      kind: "add",
      category: "Saved",
    });
  });
});

describe("checkName", () => {
  it("refuses a name with a sheet separator", () => {
    expect(checkName(seedSchema(), "a,b")).toEqual({
      kind: "refused",
      text: REFUSAL,
    });
    expect(checkName(seedSchema(), "a\nb")).toEqual({
      kind: "refused",
      text: REFUSAL,
    });
  });

  it("finds an empty name", () => {
    expect(checkName(seedSchema(), "   ")).toEqual({ kind: "empty" });
    expect(checkName(seedSchema(), "\u200B")).toEqual({ kind: "empty" });
  });

  it("reports an existing name with the list's spelling", () => {
    expect(checkName(seedSchema(), " tech  INTERVIEW ")).toEqual({
      kind: "exists",
      label: "Tech interview",
      category: "In progress",
    });
  });

  it("reports a new name", () => {
    expect(checkName(seedSchema(), "Phone screen")).toEqual({
      kind: "new",
      label: "Phone screen",
    });
  });
});
