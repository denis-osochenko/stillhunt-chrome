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
