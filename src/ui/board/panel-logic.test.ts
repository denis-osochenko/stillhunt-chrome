import { describe, expect, it } from "vitest";
import { must } from "../../../test/helpers/must";
import type { TrackerSnapshot } from "../../service/snapshot";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { rowKey } from "../../tracker/keys";
import { SEED_LABELS } from "../../tracker/labels";
import { SEED_SETTINGS } from "../../tracker/settings";
import type { TrackerRow, TrackerSchema } from "../../tracker/types";
import {
  canSetUpdated,
  dateText,
  footerText,
  isHttp,
  isTyped,
  makesDuplicate,
  pickedDate,
  statusOptions,
} from "./panel-logic";

const schema = (over: Partial<TrackerSchema> = {}): TrackerSchema => ({
  columns: {},
  extraHeaders: [],
  statusMode: "single",
  labels: [...SEED_LABELS],
  categories: [...SEED_CATEGORIES],
  settings: { ...SEED_SETTINGS },
  ...over,
});

const snap = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot => ({
  backend: "google-sheets",
  source: { name: "My jobs", id: "s1" },
  schema: schema(),
  rows: [],
  unknownLabels: [],
  readOnly: false,
  loadedAt: null,
  stale: false,
  pendingWrites: 0,
  ...over,
});

const row = (over: Partial<TrackerRow> = {}): TrackerRow => ({
  ref: { key: rowKey("Acme", "Engineer"), rowNumber: 2 },
  company: "Acme",
  title: "Engineer",
  status: ["Saved"],
  updatedOn: "2026-12-16",
  extra: {},
  ...over,
});

describe("isHttp", () => {
  it("accepts http and https addresses with no spaces", () => {
    expect(isHttp("https://a.b/c")).toBe(true);
    expect(isHttp("HTTP://x.y")).toBe(true);
  });

  it("refuses a link with a space, another scheme and an empty text", () => {
    expect(isHttp("http://a b")).toBe(false);
    expect(isHttp("ftp://x")).toBe(false);
    expect(isHttp("")).toBe(false);
  });
});

describe("makesDuplicate", () => {
  const r = (company: string, title: string, n: number): TrackerRow => ({
    ref: { key: rowKey(company, title), rowNumber: n },
    company,
    title,
    status: [],
    extra: {},
  });
  const rows = [r("Acme", "Dev", 2), r("Globex", "Dev", 3)];

  it("is true when the new Company or Title matches another row", () => {
    expect(makesDuplicate(rows, must(rows[0]), "company", "globex")).toBe(true);
    expect(makesDuplicate(rows, must(rows[1]), "title", "Dev")).toBe(false);
  });

  it("is false for the row's own key and for a free name", () => {
    expect(makesDuplicate(rows, must(rows[0]), "company", "ACME")).toBe(false);
    expect(makesDuplicate(rows, must(rows[0]), "company", "Initech")).toBe(
      false,
    );
  });
});

describe("panel-logic", () => {
  it("formats dates", () => {
    expect(dateText("2026-11-30")).toBe("30 Nov 2026");
  });

  it("takes a picked date only when it is a real date up to today", () => {
    const today = "2026-12-18";
    expect(pickedDate("2026-12-10", today)).toBe("2026-12-10");
    expect(pickedDate("2026-12-18", today)).toBe("2026-12-18");
    for (const v of ["", "x", "2026-12-19", "2026-02-30", "0202-01-01"])
      expect(pickedDate(v, today)).toBeNull();
  });
});

describe("statusOptions", () => {
  it("lists every label of the schema in order, each in its category group", () => {
    const opts = statusOptions(snap(), "Applied");
    expect(opts.map((o) => o.value)).toEqual(SEED_LABELS.map((l) => l.label));
    expect(opts.map((o) => o.label)).toEqual(SEED_LABELS.map((l) => l.label));
    expect(opts.map((o) => ("group" in o ? o.group : undefined))).toEqual(
      SEED_LABELS.map((l) => l.category),
    );
  });

  it("gives a tone only when the label's category has a sheet colour", () => {
    const opts = statusOptions(snap(), "Applied");
    expect(opts.find((o) => o.value === "Saved")?.tone).not.toBeNull();
    expect(opts.find((o) => o.value === "Applied")?.tone).toBeNull();
  });

  it("appends a current label the schema does not list, under In progress", () => {
    const opts = statusOptions(snap(), "Ghosted");
    expect(opts).toHaveLength(SEED_LABELS.length + 1);
    expect(opts.at(-1)).toMatchObject({
      value: "Ghosted",
      label: "Ghosted",
      group: "In progress",
    });
  });

  it("does not append a current label that differs only in case or spacing", () => {
    expect(statusOptions(snap(), "applied")).toHaveLength(SEED_LABELS.length);
    expect(statusOptions(snap(), "  Applied ")).toHaveLength(
      SEED_LABELS.length,
    );
  });

  it("puts No status first when the current status is empty", () => {
    const opts = statusOptions(snap(), "");
    expect(opts[0]).toEqual({ value: "", label: "No status", tone: null });
    expect(opts.slice(1).map((o) => o.value)).toEqual(
      SEED_LABELS.map((l) => l.label),
    );
  });
});

describe("footerText", () => {
  it("shows the failure first, whatever else is in flight", () => {
    expect(footerText("Can't reach Google Sheets.", false, null)).toBe(
      "Can't reach Google Sheets.",
    );
    expect(footerText("Can't reach Google Sheets.", true, "saving")).toBe(
      "Can't reach Google Sheets.",
    );
  });

  it("shows Saving… while a write is in flight", () => {
    expect(footerText(null, true, null)).toBe("Saving…");
    expect(footerText(null, false, "saving")).toBe("Saving…");
  });

  it("shows Waiting to save for a queued retry", () => {
    expect(footerText(null, false, "waiting")).toBe("Waiting to save");
  });

  it("shows Saved when nothing is in flight", () => {
    expect(footerText(null, false, null)).toBe("Saved");
  });
});

describe("canSetUpdated", () => {
  const dated = (over: Partial<TrackerSnapshot> = {}) =>
    snap({ schema: schema({ columns: { "Updated on": 5 } }), ...over });

  it("is true for an editable tracker with an Updated on column", () => {
    expect(canSetUpdated(dated(), row())).toBe(true);
  });

  it("is false for a read-only tracker", () => {
    expect(canSetUpdated(dated({ readOnly: true }), row())).toBe(false);
  });

  it("is false when the sheet has no Updated on column", () => {
    expect(canSetUpdated(snap(), row())).toBe(false);
  });

  it("is false when the Updated on cell is a formula, however it is written", () => {
    expect(canSetUpdated(dated(), row({ formulas: ["Updated on"] }))).toBe(
      false,
    );
    expect(canSetUpdated(dated(), row({ formulas: ["updated on"] }))).toBe(
      false,
    );
  });

  it("is false without a snapshot", () => {
    expect(canSetUpdated(null, row())).toBe(false);
  });
});

describe("isTyped", () => {
  const r = (typed?: string[]): TrackerRow => ({
    ref: { key: "acme|engineer", rowNumber: 2 },
    company: "Acme",
    title: "Engineer",
    status: ["Applied"],
    extra: { Rating: "4.5" },
    ...(typed ? { typed } : {}),
  });
  it("is true for a header in row.typed", () => {
    expect(isTyped(r(["Rating"]), "Rating")).toBe(true);
  });
  it("is false for another header", () => {
    expect(isTyped(r(["Rating"]), "Source")).toBe(false);
  });
  it("is false when typed is missing", () => {
    expect(isTyped(r(), "Rating")).toBe(false);
  });
});
