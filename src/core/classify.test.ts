import { expect, it } from "vitest";
import type { JobCard } from "../sites/types";
import type { TrackerRow } from "../tracker/types";
import { buildIndex, classify } from "./classify";

let n = 1;
function row(
  company: string,
  title: string,
  status: string[],
  addedOn?: string,
): TrackerRow {
  const r: TrackerRow = {
    ref: { key: `k${n}`, rowNumber: ++n },
    company,
    title,
    status,
    extra: {},
  };
  if (addedOn) r.addedOn = addedOn;
  return r;
}
const card = (
  company: string,
  title: string,
  flags: JobCard["flags"] = [],
): JobCard => ({ company, title, postedMinutesAgo: null, flags });

const idx = buildIndex([
  row("Supabase", "Engineering Manager - Spark", ["Applied"], "2026-10-30"),
  row(
    "Samba",
    "Capture & Harvesting Eng Manager",
    ["Applied", "Rejected"],
    "2026-09-28",
  ),
  row(
    "Samba",
    "Senior Engineering Manager - Data Delivery",
    ["Applied", "Position closed"],
    "2026-10-12",
  ),
  row("Samba", "Old one", ["Applied"]),
  row("Kiss My Apps", "VP of Engineering", []),
  row("", "Orphan", []),
]);

it("exact match is strong with tracker reason", () => {
  expect(
    classify(card(" supabase", "Engineering  manager - Spark"), idx),
  ).toEqual({
    level: "strong",
    reason: "In tracker: Applied · added 30 Oct",
  });
});

it("exact match plus flags capitalizes them", () => {
  expect(
    classify(card("Supabase", "Engineering Manager - Spark", ["viewed"]), idx)
      .reason,
  ).toBe("In tracker: Applied · added 30 Oct · Viewed");
});

it("exact match uses the current (last) label of the chain", () => {
  expect(
    classify(card("Samba", "Capture & Harvesting Eng Manager"), idx).reason,
  ).toBe("In tracker: Rejected · added 28 Sep");
});

it('exact match without status or date shows bare "In tracker"', () => {
  expect(classify(card("Kiss My Apps", "VP of Engineering"), idx).reason).toBe(
    "In tracker",
  );
});

it("flags only is strong", () => {
  expect(classify(card("Nowhere", "X", ["saved"]), idx)).toEqual({
    level: "strong",
    reason: "Saved on LinkedIn",
  });
  expect(classify(card("Nowhere", "X", ["viewed", "saved"]), idx).reason).toBe(
    "Viewed · Saved on LinkedIn",
  );
});

it("company reason uses most recent dated row and +N more", () => {
  expect(classify(card("Samba", "Engineering Manager"), idx)).toEqual({
    level: "light",
    reason:
      'Company in tracker: "Senior Engineering Manager - Data Delivery" (Position closed) +2 more',
  });
});

it("undated rows are oldest; ties keep tracker order", () => {
  const i = buildIndex([
    row("A", "Undated", ["Saved"]),
    row("A", "First", ["Applied"], "2026-01-02"),
    row("A", "Second", ["Offer"], "2026-01-02"),
  ]);
  expect(classify(card("A", "Other"), i).reason).toBe(
    'Company in tracker: "First" (Applied) +2 more',
  );
  const j = buildIndex([
    row("B", "Undated one", ["Saved"]),
    row("B", "Undated two", []),
  ]);
  expect(classify(card("B", "Other"), j).reason).toBe(
    'Company in tracker: "Undated one" (Saved) +1 more',
  );
});

it("company reason omits empty status and +N", () => {
  expect(classify(card("Kiss My Apps", "CTO"), idx).reason).toBe(
    'Company in tracker: "VP of Engineering"',
  );
});

it("unknown company without flags is none; rows without a company are not indexed", () => {
  expect(classify(card("Globex", "VP"), idx)).toEqual({
    level: "none",
    reason: null,
  });
  expect(idx.has("")).toBe(false);
});

it("date formatting does not shift with the timezone and uses English months", () => {
  const i = buildIndex([
    row("D", "T", [], "2026-12-01"),
    row("E", "T", [], "2026-01-09"),
  ]);
  expect(classify(card("D", "T"), i).reason).toBe("In tracker · added 1 Dec");
  expect(classify(card("E", "T"), i).reason).toBe("In tracker · added 9 Jan");
});

// add-page HLD §4: company-only rows (empty Title) dim strongly.
const coIdx = (...rows: TrackerRow[]) => buildIndex(rows);

it.each(["", "   "])(
  "company-only row (title %j) is strong with the exact reason format",
  (title) => {
    const i = coIdx(row("Blocked Co", title, ["Not interested"], "2026-10-30"));
    expect(classify(card("Blocked Co", "Any role", ["viewed"]), i)).toEqual({
      level: "strong",
      reason: "In tracker: Not interested · added 30 Oct · Viewed",
    });
  },
);

it("exact row for the same company wins over a company-only row", () => {
  const i = coIdx(
    row("Acme", "   ", ["Not interested"], "2026-11-01"),
    row("Acme", "Dev", ["Applied"], "2026-10-01"),
  );
  expect(classify(card("Acme", "Dev"), i).reason).toBe(
    "In tracker: Applied · added 1 Oct",
  );
});

it("two company-only rows: the latest addedOn wins", () => {
  const i = coIdx(
    row("Acme", "", ["Old"], "2026-01-01"),
    row("Acme", " ", ["New"], "2026-06-01"),
  );
  expect(classify(card("Acme", "Dev"), i).reason).toBe(
    "In tracker: New · added 1 Jun",
  );
});

it("company-only beats LinkedIn flags and the company-light rule", () => {
  const i = coIdx(
    row("Acme", "", ["Blocked"]),
    row("Acme", "Other role", ["Applied"]),
  );
  expect(classify(card("Acme", "Dev", ["applied"]), i)).toEqual({
    level: "strong",
    reason: "In tracker: Blocked · Applied",
  });
});
