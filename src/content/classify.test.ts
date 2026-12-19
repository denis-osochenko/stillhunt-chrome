import { expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import type { JobCard } from "@/sites/types";
import type { TrackerRow } from "@/tracker/types";
import { toneFromColour, toneKey } from "@/tracker/tone";
import { linkedinAdapter } from "@@/test/helpers/linkedin";
import type { PageRow, PageTones } from "@/tracker/page-view";
import { buildIndex, classify as classifyFor, siteText } from "./classify";

const linkedin = siteText(linkedinAdapter);
const classify = (
  c: JobCard,
  index: Map<string, PageRow[]>,
  tones: PageTones = {},
) => classifyFor(c, index, tones, linkedin);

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
  ).toMatchObject({
    level: "strong",
    reason: "In tracker: Applied · added 30 Oct",
  });
});

it("exact match plus flags capitalizes them", () => {
  expect(
    classify(card("Supabase", "Engineering Manager - Spark", ["viewed"]), idx)
      .reason,
  ).toBe("In tracker: Applied · added 30 Oct · Viewed on LinkedIn");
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
  expect(classify(card("Nowhere", "X", ["saved"]), idx)).toMatchObject({
    level: "strong",
    reason: "Saved on LinkedIn",
  });
  expect(classify(card("Nowhere", "X", ["viewed", "saved"]), idx).reason).toBe(
    "Viewed · Saved on LinkedIn",
  );
});

it("company reason uses most recent dated row and +N more", () => {
  expect(classify(card("Samba", "Engineering Manager"), idx)).toMatchObject({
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
  expect(classify(card("Globex", "VP"), idx)).toMatchObject({
    level: "none",
    reason: null,
    badge: null,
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

it.each(["", "   "])(
  "company-only row (title %j) is strong with the exact reason format",
  (title) => {
    const i = buildIndex([
      row("Blocked Co", title, ["Not interested"], "2026-10-30"),
    ]);
    expect(
      classify(card("Blocked Co", "Any role", ["viewed"]), i),
    ).toMatchObject({
      level: "strong",
      reason: "In tracker: Not interested · added 30 Oct · Viewed on LinkedIn",
    });
  },
);

it("exact row for the same company wins over a company-only row", () => {
  const i = buildIndex([
    row("Acme", "   ", ["Not interested"], "2026-11-01"),
    row("Acme", "Dev", ["Applied"], "2026-10-01"),
  ]);
  expect(classify(card("Acme", "Dev"), i).reason).toBe(
    "In tracker: Applied · added 1 Oct",
  );
});

it("two company-only rows: the latest addedOn wins", () => {
  const i = buildIndex([
    row("Acme", "", ["Old"], "2026-01-01"),
    row("Acme", " ", ["New"], "2026-06-01"),
  ]);
  expect(classify(card("Acme", "Dev"), i).reason).toBe(
    "In tracker: New · added 1 Jun",
  );
});

it("company-only beats LinkedIn flags and the company-light rule", () => {
  const i = buildIndex([
    row("Acme", "", ["Blocked"]),
    row("Acme", "Other role", ["Applied"]),
  ]);
  expect(classify(card("Acme", "Dev", ["applied"]), i)).toMatchObject({
    level: "strong",
    reason: "In tracker: Blocked · Applied on LinkedIn",
  });
});

// Badge: the split chip's two parts.

const applied = must(toneFromColour("#2e7d32"));
const rejected = must(toneFromColour("#c62828"));
const tones = {
  [toneKey("Applied")]: applied,
  [toneKey("Rejected")]: rejected,
};

it("tracked badge: label, then date and flags; tone from the label", () => {
  expect(
    classify(
      card("Supabase", "Engineering Manager - Spark", ["viewed"]),
      idx,
      tones,
    ).badge,
  ).toEqual({
    status: "Applied",
    details: "added 30 Oct · Viewed on LinkedIn",
    tone: applied,
    kind: "tracked",
  });
});

it("tracked badge uses the current label of the chain", () => {
  const b = classify(
    card("Samba", "Capture & Harvesting Eng Manager"),
    idx,
    tones,
  ).badge;
  expect(b?.status).toBe("Rejected");
  expect(b?.tone).toBe(rejected);
});

it("tone lookup folds the label (case, accents, spacing)", () => {
  const i = buildIndex([row("Z", "T", ["  APPLIED "])]);
  expect(classify(card("Z", "T"), i, tones).badge?.tone).toBe(applied);
});

it("tracked badge without label or date: 'In tracker', no details, neutral", () => {
  expect(
    classify(card("Kiss My Apps", "VP of Engineering"), idx, tones).badge,
  ).toEqual({
    status: "In tracker",
    details: "",
    tone: null,
    kind: "tracked",
  });
});

it("a label without a colour is neutral", () => {
  expect(
    classify(card("Supabase", "Engineering Manager - Spark"), idx).badge?.tone,
  ).toBeNull();
});

it("company-only row gives a tracked badge", () => {
  const i = buildIndex([row("Blocked Co", "", ["Applied"], "2026-10-30")]);
  expect(
    classify(card("Blocked Co", "Any", ["saved"]), i, tones).badge,
  ).toEqual({
    status: "Applied",
    details: "added 30 Oct · Saved on LinkedIn",
    tone: applied,
    kind: "tracked",
  });
});

it("linkedin badge: flags only, no details, neutral", () => {
  expect(
    classify(card("Nowhere", "X", ["viewed", "saved"]), idx, tones).badge,
  ).toEqual({
    status: "Viewed · Saved on LinkedIn",
    details: "",
    tone: null,
    kind: "site",
  });
});

it("company badge: title, label, +N more; tone of the most recent row's label", () => {
  expect(
    classify(card("Samba", "Engineering Manager"), idx, tones).badge,
  ).toEqual({
    status: "Same company",
    details:
      "Senior Engineering Manager - Data Delivery · Position closed · +2 more",
    tone: null, // "Position closed" has no colour here
    kind: "company",
  });
  expect(classify(card("Supabase", "Other"), idx, tones).badge).toEqual({
    status: "Same company",
    details: "Engineering Manager - Spark · Applied",
    tone: applied,
    kind: "company",
  });
  expect(classify(card("Kiss My Apps", "CTO"), idx, tones).badge?.details).toBe(
    "VP of Engineering",
  );
});

it("no badge for none", () => {
  expect(classify(card("Globex", "VP"), idx, tones).badge).toBeNull();
});

it("LinkedIn's marks on a tracked job say 'on LinkedIn' once, after the last mark", () => {
  const i = buildIndex([row("Acme", "Dev", ["Saved"], "2026-10-30")]);
  const c = classify(card("Acme", "Dev", ["viewed", "saved"]), i, tones);
  expect(c.badge?.details).toBe("added 30 Oct · Viewed · Saved on LinkedIn");
  expect(c.reason).toBe(
    "In tracker: Saved · added 30 Oct · Viewed · Saved on LinkedIn",
  );
});

it("another site's name and flag labels word the marks", () => {
  const indeed = siteText({
    name: "Indeed",
    flagLabels: { viewed: "Visited" },
  });
  const c = classifyFor(
    card("Nowhere", "X", ["viewed", "saved"]),
    idx,
    {},
    indeed,
  );
  expect(c.reason).toBe("Visited · Saved on Indeed");
  expect(c.badge?.kind).toBe("site");
  const t = classifyFor(
    card("Supabase", "Engineering Manager - Spark", ["viewed"]),
    idx,
    {},
    indeed,
  );
  expect(t.reason).toBe(
    "In tracker: Applied · added 30 Oct · Visited on Indeed",
  );
});
