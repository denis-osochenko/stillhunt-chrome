import { describe, expect, it } from "vitest";
import type { TrackerRow } from "../../../tracker/types";
import { matches, searchText } from "./search";

const row = (over: Partial<TrackerRow> = {}): TrackerRow => ({
  ref: { key: "acme|engineer", rowNumber: 2 },
  company: "Acme",
  title: "Engineer",
  status: ["Applied"],
  extra: {},
  ...over,
});

describe("searchText", () => {
  it("folds case, accents and whitespace over every searched field", () => {
    const text = searchText(
      row({
        company: "  Café  Corp ",
        title: "Dév",
        link: "https://Jobs.Example.COM/a",
        notes: "Remote  first",
        salary: "120K",
        status: ["Applied", "HR screening"],
        extra: { "Office City": "Lisboa" },
      }),
    );
    expect(text).toBe(
      "cafe corp dev https://jobs.example.com/a remote first 120k hr screening lisboa",
    );
  });
});

describe("searchText typed cells", () => {
  it("finds the formatted text of a typed cell", () => {
    const text = searchText(
      row({
        extra: { Rating: "4.5", Due: "30 Nov 2026" },
        typed: ["Rating", "Due"],
      }),
    );
    expect(matches(text, "4.5")).toBe(true);
    expect(matches(text, "30 nov 2026")).toBe(true);
  });
});

describe("matches", () => {
  it("resume finds Résumé", () => {
    const text = searchText(
      row({ title: "Résumé Writer", company: "Café Ltd" }),
    );
    expect(matches(text, "resume")).toBe(true); // accent-free query finds the accented row
    expect(matches(text, "résumé")).toBe(true); // an accented query is folded the same way
    expect(matches(text, "RESUME WRITER")).toBe(true);
    expect(matches(text, "cafe")).toBe(true);
    expect(matches(text, "resume senior")).toBe(false);
  });

  it("every word must match", () => {
    const text = searchText(row());
    expect(matches(text, "acme engineer")).toBe(true);
    expect(matches(text, "ENGINEER acme")).toBe(true);
    expect(matches(text, "acme globex")).toBe(false);
    expect(matches(text, "acme   engineer  ")).toBe(true);
    expect(matches(text, "acme")).toBe(true);
  });

  it("matches user column values", () => {
    const text = searchText(
      row({ extra: { Location: "Remote", Team: "Core" } }),
    );
    expect(matches(text, "remote")).toBe(true);
    expect(matches(text, "core")).toBe(true);
    expect(matches(text, "remote core")).toBe(true);
    expect(matches(text, "onsite")).toBe(false);
  });

  it("matches the current label only", () => {
    const text = searchText(row({ status: ["Applied", "HR screening"] }));
    expect(matches(text, "hr screening")).toBe(true);
    expect(matches(text, "applied")).toBe(false);
  });

  it("matches Salary and Link", () => {
    const text = searchText(
      row({ salary: "120K EUR", link: "https://jobs.example.com/open/42" }),
    );
    expect(matches(text, "120k")).toBe(true);
    expect(matches(text, "jobs.example.com/open/42")).toBe(true);
    expect(matches(text, "salary")).toBe(false); // the header is not searched
  });

  it("empty query matches all", () => {
    const text = searchText(row());
    expect(matches(text, "")).toBe(true);
    expect(matches(text, "   ")).toBe(true);
  });
});

describe("search with Unicode edge cases", () => {
  it("ligature ﬁ matches ofi", () => {
    const text = searchText(row({ company: "Oﬁce" })); // U+FB01 ligature
    expect(matches(text, "ofi")).toBe(true);
  });

  it("full-width letters match their ASCII forms", () => {
    const text = searchText(row({ company: "ＡＣＭＥ" })); // U+FF21…
    expect(matches(text, "acme")).toBe(true);
  });

  it("Turkish dotted I folds to i; dotless ı stays a letter of its own", () => {
    const dotted = searchText(row({ company: "İstanbul" })); // U+0130
    expect(matches(dotted, "istanbul")).toBe(true);
    const dotless = searchText(row({ company: "ılık" })); // U+0131 twice
    // ı is neither a case variant nor an accent: NFKC and folding keep it.
    expect(matches(dotless, "ilik")).toBe(false);
  });

  it("zero-width space is invisible in both text and query", () => {
    expect(matches(searchText(row({ company: "Ac\u200Bme" })), "acme")).toBe(
      true,
    );
    expect(matches(searchText(row({ company: "Acme" })), "ac\u200Bme")).toBe(
      true,
    );
  });
});
