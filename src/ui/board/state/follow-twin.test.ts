import { describe, expect, it } from "vitest";
import { rowKey, twinKey } from "@/tracker/keys";
import type { TrackerRow } from "@/tracker/types";
import { followTwin } from "./follow-twin";

const job = rowKey("Acme", "");
const [A, A2, B, C] = ["a", "a2", "b", "c"].map((m) => twinKey(job, m)) as [
  string,
  string,
  string,
  string,
];
const rows = (...keys: string[]): TrackerRow[] =>
  keys.map((key, i) => ({
    ref: { key, rowNumber: i + 2 },
    company: "Acme",
    title: "",
    status: [],
    extra: {},
  }));

describe("followTwin", () => {
  it("follows the one row whose key changed", () => {
    expect(followTwin(A, rows(A, B), rows(B, A2))).toBe(A2);
    expect(followTwin(B, rows(A, B), rows(B, A2))).toBe(B);
  });

  it("does not guess when several changed, or one came or went", () => {
    expect(followTwin(A, rows(A, B), rows(A2, C))).toBe(A);
    expect(followTwin(A, rows(A, B), rows(job))).toBe(A);
    expect(followTwin(A, rows(A, B), rows(B))).toBe(A);
    expect(followTwin(job, rows(job), rows(A, B))).toBe(job);
  });

  it("leaves a key alone that was not there before (a rename on its way)", () => {
    expect(followTwin("x", rows(A, B), rows(A2, B))).toBe("x");
  });
});
