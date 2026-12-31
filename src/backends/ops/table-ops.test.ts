import { describe, expect, it } from "vitest";
import { SEED_CATEGORIES as D, categoriesTable } from "@/tracker/categories";
import { formattingVersion, ruleSpecs, type RuleSpec } from "@/tracker/colors";
import { localDateToSerial } from "@/tracker/dates";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import { TrackerError, type TrackerErrorCode } from "@/errors";
import { normalizeSetting, seededSettings } from "./settings-ops";
import {
  addLabels,
  ensureFormatting,
  ensureSchema,
  insertRow,
  setSetting,
  parseDocument,
  setStatus,
  setStatusMode,
  sortDocument,
  type TrackerDocument,
} from "./table-ops";

const TODAY = "2026-03-15";

function makeDoc(): TrackerDocument {
  return {
    tables: {
      main: [
        [
          "Company",
          "Title",
          "Status",
          "Added on",
          "Updated on",
          "Notes",
          "Referral",
        ],
        [
          "Acme",
          "Engineer",
          "Applied",
          "2026-03-01",
          "2026-03-01",
          "n1",
          "Bob",
        ],
        ["Globex", "Designer", "Saved", "", "2026-03-02", "", ""],
      ],
      statuses: statusesTable(SEED_LABELS),
      settings: settingsTable({ statusMode: "single" }),
      categories: categoriesTable(D),
    },
    rules: [
      { ours: false, spec: "user A" },
      {
        ours: true,
        spec: {
          kind: "category",
          category: "Closed",
          labels: ["Old"],
          color: "#000000",
        },
      },
      { ours: false, spec: "user B" },
    ],
  };
}

function parseDocumentLabels(d: TrackerDocument): string[] {
  return parseDocument(d).schema.labels.map((l) => l.label);
}

function deepFreeze<T>(o: T): T {
  if (typeof o === "object" && o !== null && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

function codeOf(fn: () => unknown): TrackerErrorCode | undefined {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(TrackerError);
    return (e as TrackerError).code;
  }
  return undefined;
}

const acme = { key: rowKey("Acme", "Engineer"), rowNumber: 2 };
const globex = { key: rowKey("Globex", "Designer"), rowNumber: 3 };

describe("table ops do not mutate their input", () => {
  const ops: [string, (d: TrackerDocument) => unknown][] = [
    [
      "insertRow",
      (d) =>
        insertRow(d, { company: "New", title: "Row", status: "Saved" }, TODAY),
    ],
    ["setStatus", (d) => setStatus(d, globex, "Applied", ["Saved"], TODAY)],
    ["ensureSchema", (d) => ensureSchema(d)],
    ["ensureFormatting", (d) => ensureFormatting(d)],
    ["setStatusMode", (d) => setStatusMode(d, "history")],
    ["setSetting", (d) => setSetting(d, "freshHours", "24")],
    ["setSetting boardColumns", (d) => setSetting(d, "boardColumns", "Offer")],
    ["setSetting staleDays", (d) => setSetting(d, "staleDays", "21")],
    [
      "addLabels",
      (d) => addLabels(d, [{ label: "Custom", category: "Offer" }]),
    ],
  ];
  for (const [name, op] of ops) {
    it(name, () => {
      const input = deepFreeze(makeDoc());
      const out = op(input) as TrackerDocument | { doc: TrackerDocument };
      expect(input).toEqual(makeDoc());
      expect(out).not.toBe(input);
    });
  }
  it("ops on empty tables", () => {
    const empty = deepFreeze<TrackerDocument>({
      tables: { main: [], statuses: [], settings: [], categories: [] },
      rules: [],
    });
    const doc = ensureSchema(empty);
    expect(empty.tables.main).toEqual([]);
    expect(doc.tables.main[0]).toEqual([...STANDARD_COLUMNS]);
    deepFreeze(doc);
    insertRow(doc, { company: "A", title: "B" }, TODAY);
    ensureFormatting(doc);
    setStatusMode(doc, "history");
  });
});

describe("insertRow", () => {
  it("returns the new doc and the ref of row 2", () => {
    const { doc, ref } = insertRow(
      makeDoc(),
      { company: " New ", title: "Row", notes: "n" },
      TODAY,
    );
    expect(ref).toEqual({ key: rowKey("New", "Row"), rowNumber: 2 });
    expect(doc.tables.main[1]).toEqual([
      " New ",
      "Row",
      "",
      TODAY,
      TODAY,
      "n",
      "",
    ]);
    expect(doc.tables.main).toHaveLength(4);
  });
  it("fails with SchemaInvalid without Company/Title columns", () => {
    const d = makeDoc();
    d.tables.main = [["Foo"]];
    expect(
      codeOf(() => insertRow(d, { company: "A", title: "B" }, TODAY)),
    ).toBe("SchemaInvalid");
  });
  it("defaults addedOn and updatedOn to today in the returned fields", () => {
    const { fields } = insertRow(
      makeDoc(),
      { company: "A", title: "B" },
      "2026-12-15",
    );
    expect(fields.addedOn).toBe("2026-12-15");
    expect(fields.updatedOn).toBe("2026-12-15");
  });
  it("keeps a passed addedOn and still defaults updatedOn", () => {
    const { fields } = insertRow(
      makeDoc(),
      { company: "A", title: "B", addedOn: "2026-01-02" },
      "2026-12-15",
    );
    expect(fields.addedOn).toBe("2026-01-02");
    expect(fields.updatedOn).toBe("2026-12-15");
  });
});

describe("a new status with a job (any-status HLD §3.1)", () => {
  const added = { label: "Phone screen", category: "In progress" };

  it("insertRow stores the cleaned spelling in the job and in the list", () => {
    const out = insertRow(
      makeDoc(),
      { company: "New", title: "Row", status: " Phone   screen " },
      TODAY,
      "in progress",
    );
    expect(out.added).toEqual(added);
    expect(out.fields.status).toBe("Phone screen");
    expect(out.doc.tables.main[1]?.[2]).toBe("Phone screen");
    expect(out.doc.tables.statuses.at(-1)).toEqual([
      "Phone screen",
      "In progress",
    ]);
  });

  it.each([undefined, "", "  "])(
    "insertRow adds nothing for the status %j",
    (status) => {
      const fields = { company: "New", title: "Row" };
      const out = insertRow(
        makeDoc(),
        status === undefined ? fields : { ...fields, status },
        TODAY,
        "Offer",
      );
      expect(out.added).toBeUndefined();
      expect(out.doc.tables.statuses).toEqual(makeDoc().tables.statuses);
    },
  );

  it("insertRow adds nothing when the tracker cannot hold the status", () => {
    const d = makeDoc();
    d.tables.main = [["Company", "Title"]];
    const out = insertRow(
      d,
      { company: "New", title: "Row", status: "Phone screen" },
      TODAY,
      "Offer",
    );
    expect(out.added).toBeUndefined();
    expect(out.doc.tables.statuses).toEqual(d.tables.statuses);
  });

  it("insertRow refuses a name with a separator", () => {
    expect(
      codeOf(() =>
        insertRow(
          makeDoc(),
          { company: "New", title: "Row", status: "A, B" },
          TODAY,
          "Offer",
        ),
      ),
    ).toBe("SchemaInvalid");
  });

  it("setStatus reports the added row and does not mutate its input", () => {
    const input = deepFreeze(makeDoc());
    const out = setStatus(
      input,
      globex,
      "Phone  screen",
      ["Saved"],
      TODAY,
      "In progress",
    );
    expect(out.result.added).toEqual(added);
    expect(out.result.transition.newCell).toBe("Phone screen");
    expect(input).toEqual(makeDoc());
  });

  it("setStatus takes the seed spelling when the Statuses tab is blank", () => {
    const d = makeDoc();
    d.tables.statuses = [];
    const out = setStatus(d, globex, "applied", ["Saved"], TODAY, "Offer");
    expect(out.result.transition.newCell).toBe("Applied");
    expect(out.result).not.toHaveProperty("added");
    expect(out.doc.tables.statuses).toEqual([]);
  });

  it("setStatus adds nothing when the job already has the status", () => {
    const d = makeDoc();
    d.tables.statuses = [["Label", "Category"]];
    const out = setStatus(d, globex, " saved ", ["Saved"], TODAY, "Saved");
    expect(out.result.transition.changed).toBe(false);
    expect(out.result).not.toHaveProperty("added");
    expect(out.doc.tables.statuses).toEqual(d.tables.statuses);
  });
});

describe("setStatus", () => {
  it("fails with SchemaInvalid without a Status column", () => {
    const d = makeDoc();
    d.tables.main = [
      ["Company", "Title"],
      ["Acme", "Engineer"],
    ];
    expect(codeOf(() => setStatus(d, acme, "Offer", [], TODAY))).toBe(
      "SchemaInvalid",
    );
  });
  it("skips Updated on when the column is missing", () => {
    const d = makeDoc();
    d.tables.main = [
      ["Company", "Title", "Status"],
      ["Acme", "Engineer", ""],
    ];
    const { doc, result } = setStatus(d, acme, "Applied", [], TODAY);
    expect(doc.tables.main[1]).toEqual(["Acme", "Engineer", "Applied"]);
    expect(result.transition.updatedOn).toBe(TODAY);
  });
  it("pads a short row before writing", () => {
    const d = makeDoc();
    d.tables.main = [d.tables.main[0] ?? [], ["Acme", "Engineer"]];
    const { doc } = setStatus(d, acme, "Saved", [], TODAY);
    expect(doc.tables.main[1]).toEqual([
      "Acme",
      "Engineer",
      "Saved",
      "",
      TODAY,
    ]);
  });
  it("returns the Status and Updated on edits", () => {
    const { edits } = setStatus(makeDoc(), globex, "Applied", ["Saved"], TODAY);
    expect(edits).toEqual([
      { rowIndex: 2, columnIndex: 2, value: "Applied", isDate: false },
      { rowIndex: 2, columnIndex: 4, value: TODAY, isDate: true },
    ]);
  });
  it("returns only the Status edit when Updated on is missing", () => {
    const d = makeDoc();
    d.tables.main = [
      ["Company", "Title", "Status"],
      ["Acme", "Engineer", ""],
    ];
    expect(setStatus(d, acme, "Applied", [], TODAY).edits).toEqual([
      { rowIndex: 1, columnIndex: 2, value: "Applied", isDate: false },
    ]);
  });
  it("returns no edits for a no-change status", () => {
    const { edits, result } = setStatus(
      makeDoc(),
      acme,
      "Applied",
      ["Applied"],
      TODAY,
    );
    expect(result.transition.changed).toBe(false);
    expect(edits).toEqual([]);
  });
  it("never touches Added on, even a serial one", () => {
    const d = makeDoc();
    const row = d.tables.main[2] ?? [];
    row[3] = localDateToSerial("2026-01-01");
    const { doc } = setStatus(d, globex, "Applied", ["Saved"], TODAY);
    expect(doc.tables.main[2]?.[3]).toBe(localDateToSerial("2026-01-01"));
    expect(doc.tables.main[2]?.[4]).toBe(TODAY);
  });
});

describe("ensureSchema", () => {
  it("appends after the last non-blank header cell", () => {
    const d = makeDoc();
    d.tables.main = [["Company", "Title", "", ""]];
    const doc = ensureSchema(d);
    expect(doc.tables.main[0]).toEqual([
      "Company",
      "Title",
      ...STANDARD_COLUMNS.slice(2),
    ]);
  });
  it("appends after the widest data row when it is wider than the header", () => {
    const d = makeDoc();
    d.tables.main = [
      ["Company", "Title", ""],
      ["Acme", "Dev", null, "x", "", null],
      ["Globex", "Ops"],
    ];
    const doc = ensureSchema(d);
    expect(doc.tables.main[0]).toEqual([
      "Company",
      "Title",
      "",
      "",
      ...STANDARD_COLUMNS.slice(2),
    ]);
    expect(doc.tables.main.slice(1)).toEqual(d.tables.main.slice(1));
  });
  it("reseeds blank Statuses and Categories, keeps header-only ones", () => {
    const d = makeDoc();
    d.tables.statuses = [[""]];
    d.tables.categories = [];
    const doc = ensureSchema(d);
    expect(doc.tables.statuses).toEqual(statusesTable(SEED_LABELS));
    expect(doc.tables.categories).toEqual(categoriesTable(D));
    d.tables.statuses = [["Label", "Category"]];
    d.tables.categories = [["Category", "Color", "Meaning"]];
    const kept = ensureSchema(d);
    expect(kept.tables.statuses).toEqual(d.tables.statuses);
    expect(kept.tables.categories).toEqual(d.tables.categories);
  });
});

describe("ensureFormatting", () => {
  it("keeps user rules in order, appends ours and writes the version", () => {
    const doc = ensureFormatting(makeDoc());
    const labels = SEED_LABELS;
    const ours: RuleSpec[] = ruleSpecs(labels, D);
    expect(doc.rules).toEqual([
      { ours: false, spec: "user A" },
      { ours: false, spec: "user B" },
      ...ours.map((spec) => ({ ours: true, spec })),
    ]);
    expect(doc.tables.settings).toEqual([
      ["Key", "Value"],
      ["Status mode", "Single"],
      ["Formatting version", formattingVersion(labels, 2, D, 7)],
    ]);
  });
  it("replaces an existing Formatting version row", () => {
    const d = makeDoc();
    d.tables.settings = settingsTable({
      statusMode: "history",
      formattingVersion: "old",
    });
    const doc = ensureFormatting(d);
    expect(doc.tables.settings).toEqual([
      ["Key", "Value"],
      ["Status mode", "History"],
      ["Formatting version", formattingVersion(SEED_LABELS, 2, D, 7)],
    ]);
  });
  it("keeps header-only Categories and Statuses and gives zero rules", () => {
    const d = makeDoc();
    d.tables.categories = [["Category", "Color", "Meaning"]];
    d.tables.statuses = [["Label", "Category"]];
    const doc = ensureFormatting(ensureSchema(d));
    expect(doc.tables.categories).toEqual(d.tables.categories);
    expect(doc.tables.statuses).toEqual(d.tables.statuses);
    expect(doc.rules.filter((r) => r.ours)).toEqual([]);
  });
  it("keeps an edited Categories table and uses its colours", () => {
    const d = makeDoc();
    d.tables.categories = categoriesTable(
      D.map((c) => (c.name === "Offer" ? { ...c, color: "#00FF00" } : c)),
    );
    const doc = ensureFormatting(d);
    expect(doc.tables.categories).toEqual(d.tables.categories);
    expect(doc.rules.filter((r) => r.ours).map((r) => r.spec)).toContainEqual(
      expect.objectContaining({ category: "Offer", color: "#00FF00" }),
    );
  });
  it("fails with SchemaInvalid without a Status column", () => {
    const d = makeDoc();
    d.tables.main = [["Company", "Title"]];
    expect(codeOf(() => ensureFormatting(d))).toBe("SchemaInvalid");
  });
  it("seeds blank Statuses and keeps the Categories it has", () => {
    const d = makeDoc();
    d.tables.statuses = [];
    const cats = categoriesTable([
      ...D,
      { name: "Paused", color: "#123456", meaning: "on hold" },
    ]);
    d.tables.categories = cats;
    const out = ensureFormatting(d);
    expect(out.tables.statuses).toEqual(statusesTable(SEED_LABELS));
    expect(out.tables.categories).toEqual(cats);
  });
});

describe("setStatusMode", () => {
  it("replaces the Status mode row in place", () => {
    const d = makeDoc();
    d.tables.settings = [
      ["Key", "Value"],
      ["Other", "x"],
      ["status MODE", "single"],
      ["Formatting version", "v"],
    ];
    expect(setStatusMode(d, "history").tables.settings).toEqual([
      ["Key", "Value"],
      ["Other", "x"],
      ["status MODE", "History"],
      ["Formatting version", "v"],
    ]);
  });
  it("appends the row when Settings has none", () => {
    const d = makeDoc();
    d.tables.settings = [["Key", "Value"]];
    expect(setStatusMode(d, "history").tables.settings).toEqual([
      ["Key", "Value"],
      ["Status mode", "History"],
    ]);
  });
});

describe("addLabels inner spaces", () => {
  it("treats labels differing only in inner spaces as one", () => {
    const d = makeDoc();
    d.tables.statuses = [
      ["Label", "Category"],
      ["Phone screen", "In progress"],
    ];
    const doc = addLabels(d, [
      { label: "phone \u00A0 screen", category: "Closed" },
    ]);
    expect(doc.tables.statuses).toEqual(d.tables.statuses);
  });
});

describe("addLabels", () => {
  it("creates Statuses with seed rows when empty", () => {
    const d = makeDoc();
    d.tables.statuses = [];
    const doc = addLabels(d, [{ label: "Custom", category: "Closed" }]);
    expect(doc.tables.statuses).toEqual([
      ...statusesTable(SEED_LABELS),
      ["Custom", "Closed"],
    ]);
  });
  it("keeps a legacy Color column intact and appends [label, category]", () => {
    const d = makeDoc();
    d.tables.statuses = [
      ["Label", "Category", "Color"],
      ["Phone call", "In progress", "#ABCDEF"],
    ];
    expect(parseDocumentLabels(d)).toContain("Phone call");
    const doc = addLabels(d, [
      { label: "Recruiter call", category: "In progress" },
    ]);
    expect(doc.tables.statuses).toEqual([
      ["Label", "Category", "Color"],
      ["Phone call", "In progress", "#ABCDEF"],
      ["Recruiter call", "In progress"],
    ]);
  });
  it("dedupes against Statuses rows only, not seed labels", () => {
    const d = makeDoc();
    d.tables.statuses = [["Label", "Category"]];
    const doc = addLabels(d, [
      { label: "Applied", category: "Applied" },
      { label: "applied", category: "Offer" },
    ]);
    expect(doc.tables.statuses).toEqual([
      ["Label", "Category"],
      ["Applied", "Applied"],
    ]);
  });
  it("writes the given category text as is, even when unknown", () => {
    const doc = addLabels(makeDoc(), [{ label: "X", category: "Nope" }]);
    expect(doc.tables.statuses.at(-1)).toEqual(["X", "Nope"]);
  });
  it("trims the stored label", () => {
    const doc = addLabels(makeDoc(), [
      { label: "  Custom ", category: "Offer" },
    ]);
    expect(doc.tables.statuses.at(-1)).toEqual(["Custom", "Offer"]);
  });
});

describe("sortDocument", () => {
  it("returns null order and the same doc when sorted", () => {
    const doc = makeDoc();
    doc.tables.main = [
      doc.tables.main[0] ?? [],
      doc.tables.main[2] ?? [],
      doc.tables.main[1] ?? [],
    ];
    const out = sortDocument(doc);
    expect(out.order).toBeNull();
    expect(out.doc).toBe(doc);
  });

  it("permutes data rows by category then Updated on, without mutating the input", () => {
    const doc = makeDoc(); // Applied, Saved
    const out = sortDocument(doc);
    expect(out.order).toEqual([1, 0]);
    expect(out.doc.tables.main.map((r) => r[0])).toEqual([
      "Company",
      "Globex",
      "Acme",
    ]);
    expect(doc.tables.main.map((r) => r[0])).toEqual([
      "Company",
      "Acme",
      "Globex",
    ]);
  });

  it("leaves rows below the last non-blank row where they are", () => {
    const doc = makeDoc();
    doc.tables.main.push([""], [""]);
    const out = sortDocument(doc);
    expect(out.doc.tables.main).toHaveLength(5);
    expect(out.doc.tables.main.map((r) => r[0])).toEqual([
      "Company",
      "Globex",
      "Acme",
      "",
      "",
    ]);
  });
});

describe("optional Title and setSetting (add-page HLD §6)", () => {
  const empty = (): TrackerDocument => ({
    tables: { main: [], statuses: [], settings: [], categories: [] },
    rules: [],
  });
  const seeded = (): TrackerDocument => ensureSchema(empty());
  const value = (d: TrackerDocument, k: string): string | undefined =>
    d.tables.settings.find((r) => r[0] === k)?.[1] as string | undefined;

  it("insertRow accepts an empty Title; the same company again is a Duplicate", () => {
    const { doc } = insertRow(seeded(), { company: "Acme", title: "" }, TODAY);
    expect(() =>
      insertRow(doc, { company: "Acme", title: "" }, TODAY),
    ).toThrowError(expect.objectContaining({ code: "Duplicate" }));
    insertRow(doc, { company: "Acme", title: "Dev" }, TODAY);
  });

  it("insertRow refuses an empty Company", () => {
    expect(() =>
      insertRow(seeded(), { company: " ", title: "X" }, TODAY),
    ).toThrowError(
      expect.objectContaining({
        code: "SchemaInvalid",
        message: "Company cannot be empty.",
      }),
    );
  });

  it("setSetting stores the canonical label spelling; empty is allowed", () => {
    const doc = setSetting(seeded(), "defaultStatus", "tech interview");
    expect(value(doc, "Default status")).toBe("Tech interview");
    expect(value(setSetting(doc, "defaultStatus", ""), "Default status")).toBe(
      "",
    );
  });

  it.each([
    ["defaultStatus", "nope"],
    ["freshHours", "0"],
    ["freshHours", "abc"],
    ["boardColumns", "Offer, Nope"],
    ["staleDays", "0"],
    ["staleDays", "1.5"],
  ] as const)("setSetting %s=%s is SchemaInvalid", (k, v) => {
    expect(() => setSetting(seeded(), k, v)).toThrowError(
      expect.objectContaining({ code: "SchemaInvalid" }),
    );
  });

  it("setSetting replaces a row, appends a missing one, leaves others", () => {
    const d = seeded();
    d.tables.settings = settingsTable({ statusMode: "history" });
    const added = setSetting(d, "freshHours", "24");
    expect(added.tables.settings).toEqual([
      ["Key", "Value"],
      ["Status mode", "History"],
      ["Fresh posts window (hours)", "24"],
    ]);
    const replaced = setSetting(added, "freshHours", "48");
    expect(value(replaced, "Fresh posts window (hours)")).toBe("48");
    expect(value(replaced, "Status mode")).toBe("History");
  });

  it("seededSettings holds the board rows in order", () => {
    expect(seededSettings()).toEqual([
      ["Key", "Value"],
      ["Status mode", "Single"],
      ["Default status", "Saved"],
      ["Fresh posts window (hours)", "12"],
      ["Board columns", "Saved, Applied, In progress, Offer, Closed"],
      ["Stale after (days)", "14"],
    ]);
  });

  it("setSetting stores boardColumns in canonical spelling joined by ', '", () => {
    const doc = setSetting(seeded(), "boardColumns", "offer ,saved");
    expect(value(doc, "Board columns")).toBe("Offer, Saved");
    expect(value(setSetting(doc, "boardColumns", ""), "Board columns")).toBe(
      "",
    );
  });

  it("boardColumns keeps a quoted category name with a comma", () => {
    const schema = {
      labels: [],
      categories: [
        { name: "Applied", color: null, meaning: "" },
        { name: "Rejected, ghosted", color: null, meaning: "" },
      ],
    };
    const raw = 'Applied, "Rejected, ghosted"';
    expect(normalizeSetting("boardColumns", raw, schema)).toBe(raw);
    expect(() =>
      normalizeSetting("boardColumns", "Applied, Rejected, ghosted", schema),
    ).toThrowError('"Rejected" is not a category.');
  });

  it("setSetting drops repeated names when storing boardColumns", () => {
    const doc = setSetting(seeded(), "boardColumns", "Offer, offer, Saved");
    expect(value(doc, "Board columns")).toBe("Offer, Saved");
  });

  it("setSetting stores a valid staleDays", () => {
    const doc = setSetting(seeded(), "staleDays", "40");
    expect(value(doc, "Stale after (days)")).toBe("40");
  });

  it("boardColumns refuses a name that is not a category, quoting it", () => {
    expect(() => setSetting(seeded(), "boardColumns", "Nope")).toThrowError(
      expect.objectContaining({
        code: "SchemaInvalid",
        message: '"Nope" is not a category.',
      }),
    );
  });

  it("staleDays refuses anything but 1..365 whole days", () => {
    expect(() => setSetting(seeded(), "staleDays", "400")).toThrowError(
      expect.objectContaining({
        code: "SchemaInvalid",
        message:
          "The stale threshold must be a whole number of days from 1 to 365.",
      }),
    );
  });

  it("normalizeSetting canonicalizes linkedinPages to On or Off", () => {
    const schema = { labels: [], categories: [] };
    expect(normalizeSetting("linkedinPages", "on", schema)).toBe("On");
    expect(normalizeSetting("linkedinPages", " OFF ", schema)).toBe("Off");
  });

  it("linkedinPages refuses anything but On or Off", () => {
    expect(() =>
      normalizeSetting("linkedinPages", "maybe", {
        labels: [],
        categories: [],
      }),
    ).toThrowError(expect.objectContaining({ message: "Use On or Off." }));
    expect(() => setSetting(seeded(), "linkedinPages", "yes")).toThrowError(
      expect.objectContaining({ code: "SchemaInvalid" }),
    );
  });

  it("setSetting on a blank Settings tab seeds first", () => {
    const d = empty();
    d.tables.main = [[...STANDARD_COLUMNS]];
    const doc = setSetting(d, "freshHours", "24");
    expect(value(doc, "Default status")).toBe("Saved");
    expect(value(doc, "Fresh posts window (hours)")).toBe("24");
  });

  it("ensureSchema leaves an existing Settings tab without the rows alone", () => {
    const d = seeded();
    d.tables.settings = settingsTable({ statusMode: "single" });
    expect(ensureSchema(d).tables.settings).toEqual(d.tables.settings);
  });
});
