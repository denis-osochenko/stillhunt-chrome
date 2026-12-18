import { describe, expect, it } from "vitest";
import { toneFromColour } from "../../../tracker/tone";
import type {
  CategoryDef,
  LabelDef,
  TrackerRow,
  TrackerSchema,
} from "../../../tracker/types";
import { toCard } from "./cards";

const cat = (name: string, color: string | null = null): CategoryDef => ({
  name,
  color,
  meaning: "",
});

const label = (l: string, category = ""): LabelDef => ({ label: l, category });

const s: TrackerSchema = {
  columns: {},
  extraHeaders: [],
  statusMode: "single",
  labels: [
    label("Saved", "Saved"),
    label("Applied", "Applied"),
    label("Tech interview", "In progress"),
  ],
  categories: [
    cat("Saved", "#FFF2CC"),
    cat("Applied"),
    cat("In progress", "#D9EAD3"),
  ],
};

const row = (over: Partial<TrackerRow> = {}): TrackerRow => ({
  ref: { key: "k1", rowNumber: 2 },
  company: "Globex",
  title: "Backend Lead",
  status: ["Applied"],
  extra: {},
  ...over,
});

const oneLabel = { labels: ["Applied"], last: false };
const twoLabels = {
  labels: ["Applied", "Contacted by Recruiter"],
  last: false,
};

describe("toCard", () => {
  it("copies the row's identity and fields", () => {
    const r = row();
    const card = toCard(r, s, oneLabel, 14, "2026-12-18");
    expect(card.key).toBe("k1");
    expect(card.ref).toEqual({ key: "k1", rowNumber: 2 });
    expect(card.company).toBe("Globex");
    expect(card.title).toBe("Backend Lead");
    expect(card.label).toBe("Applied");
    expect(card.pending).toBeNull();
  });

  it("the label is the last status entry; an empty status has none", () => {
    expect(
      toCard(
        row({ status: ["Saved", "Tech interview"] }),
        s,
        twoLabels,
        14,
        "2026-12-18",
      ).label,
    ).toBe("Tech interview");
    expect(
      toCard(row({ status: [] }), s, oneLabel, 14, "2026-12-18").label,
    ).toBe("");
    expect(
      toCard(row({ status: [""] }), s, oneLabel, 14, "2026-12-18").label,
    ).toBe("");
  });

  it("the tone comes from the label's category colour", () => {
    expect(toCard(row(), s, oneLabel, 14, "2026-12-18").tone).toBeNull(); // Applied has no colour
    const withColour = toCard(
      row({ status: ["Saved"] }),
      s,
      { labels: ["Saved"], last: false },
      14,
      "2026-12-18",
    );
    expect(withColour.tone).toEqual(toneFromColour("#FFF2CC"));
  });

  it("an unknown label takes the In progress tone (initial §5.4 fallback)", () => {
    const card = toCard(
      row({ status: ["Ghost"] }),
      s,
      oneLabel,
      14,
      "2026-12-18",
    );
    expect(card.label).toBe("Ghost");
    expect(card.tone).toEqual(toneFromColour("#D9EAD3"));
  });

  it("hides the pill when the column's only label is the card's label", () => {
    expect(toCard(row(), s, oneLabel, 14, "2026-12-18").showPill).toBe(false);
  });

  it("shows the pill when the column holds more than one label", () => {
    expect(toCard(row(), s, twoLabels, 14, "2026-12-18").showPill).toBe(true);
  });

  it("shows the pill for a label outside the column's labels (fallback, No status)", () => {
    const fallback = toCard(
      row({ status: ["Ghost"] }),
      s,
      oneLabel,
      14,
      "2026-12-18",
    );
    expect(fallback.showPill).toBe(true);
    const noStatus = toCard(
      row({ status: [] }),
      s,
      { labels: [], last: false },
      14,
      "2026-12-18",
    );
    expect(noStatus.showPill).toBe(false); // nothing to show
    const noStatusLabel = toCard(
      row({ status: ["Ghost"] }),
      s,
      { labels: [], last: false },
      14,
      "2026-12-18",
    );
    expect(noStatusLabel.showPill).toBe(true);
  });

  it("counts age in whole local days from Updated on, falling back to Added on", () => {
    const today = "2026-12-18";
    expect(
      toCard(
        row({ updatedOn: today, addedOn: "2026-11-01" }),
        s,
        oneLabel,
        14,
        today,
      ).ageDays,
    ).toBe(0);
    expect(
      toCard(row({ updatedOn: "2026-12-02" }), s, oneLabel, 14, today).ageDays,
    ).toBe(16);
    expect(
      toCard(row({ addedOn: "2026-12-17" }), s, oneLabel, 14, today).ageDays,
    ).toBe(1);
    expect(toCard(row(), s, oneLabel, 14, today).ageDays).toBeNull();
  });

  it("is stale at exactly staleDays, not before", () => {
    const today = "2026-12-18";
    expect(
      toCard(row({ updatedOn: "2026-12-04" }), s, oneLabel, 14, today).stale,
    ).toBe(true); // 14 days
    expect(
      toCard(row({ updatedOn: "2026-12-05" }), s, oneLabel, 14, today).stale,
    ).toBe(false); // 13 days
    expect(toCard(row(), s, oneLabel, 14, today).stale).toBe(false); // no date
  });

  it("the last column is never stale", () => {
    const card = toCard(
      row({ updatedOn: "2026-11-01" }),
      s,
      { labels: ["Applied"], last: true },
      14,
      "2026-12-18",
    );
    expect(card.ageDays).toBe(47);
    expect(card.stale).toBe(false);
  });

  it("flags non-empty notes only", () => {
    expect(
      toCard(row({ notes: "Referred by Sam" }), s, oneLabel, 14, "2026-12-18")
        .hasNotes,
    ).toBe(true);
    expect(
      toCard(row({ notes: "   " }), s, oneLabel, 14, "2026-12-18").hasNotes,
    ).toBe(false);
    expect(toCard(row(), s, oneLabel, 14, "2026-12-18").hasNotes).toBe(false);
  });
});
