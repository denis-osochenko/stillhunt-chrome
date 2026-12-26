import { describe, expect, it } from "vitest";
import type { Detail } from "@/tracker/details";
import {
  GIVE_NAME,
  namesOthers,
  nameProblem,
  resyncRows,
  restoreIndex,
  valueProblem,
  type DetailRow,
} from "./my-details-rows";

const row = (
  id: number,
  name: string,
  value: string,
  saved: Detail | null = { name, value },
): DetailRow => ({ id, name, value, saved, error: "" });

describe("nameProblem", () => {
  it("refuses an empty name with the PRD wording", () => {
    expect(nameProblem("   ", [])).toBe(GIVE_NAME);
    expect(GIVE_NAME).toBe("Give this detail a name.");
  });

  it("refuses a name used already, ignoring case and extra spaces", () => {
    expect(nameProblem("  github ", ["GitHub"])).toBe(
      "“github” is already in the list.",
    );
    expect(nameProblem("Git  Hub", ["GitHub"])).toBeNull();
  });

  it("accepts a new name", () => {
    expect(nameProblem("Portfolio", ["GitHub"])).toBeNull();
  });

  it("refuses a name over 40 characters", () => {
    expect(nameProblem("x".repeat(41), [])).toBe(
      "Keep the name to 40 characters.",
    );
  });
});

describe("valueProblem", () => {
  it("accepts up to 500 characters and refuses more", () => {
    expect(valueProblem("v".repeat(500))).toBeNull();
    expect(valueProblem("v".repeat(501))).toBe(
      "Keep the value to 500 characters.",
    );
  });
});

describe("namesOthers", () => {
  it("uses the sheet's name for a written row and the typed one for a new row", () => {
    const rows = [
      row(1, "Phone", "x"),
      row(2, "Typed", "", null),
      row(3, "Edited", "", { name: "Original", value: "" }),
    ];
    expect(namesOthers(rows, 1)).toEqual(["Typed", "Original"]);
  });
});

describe("restoreIndex", () => {
  const rows = [
    row(1, "Full name", ""),
    row(2, "Email", ""),
    row(3, "Phone", ""),
  ];

  it("puts a row first for null and after the named row otherwise", () => {
    expect(restoreIndex(rows, null)).toBe(0);
    expect(restoreIndex(rows, "email")).toBe(2);
  });

  it("puts a row at the end of the written rows when its neighbour is gone", () => {
    expect(restoreIndex(rows, "LinkedIn")).toBe(3);
  });

  it("does not count rows not written yet", () => {
    const withNew = [...rows, row(4, "", "", null)];
    expect(restoreIndex(withNew, "Phone")).toBe(3);
    expect(restoreIndex(withNew, "Nope")).toBe(3);
  });
});

describe("resyncRows", () => {
  let next = 100;
  const nextId = () => next++;

  it("takes the sheet's list, with the ids of rows that stay", () => {
    const rows = [row(1, "Full name", "a"), row(2, "Email", "b")];
    const out = resyncRows(
      rows,
      [
        { name: "Email", value: "b2" },
        { name: "Full name", value: "a" },
      ],
      nextId,
    );
    expect(out.map((r) => [r.id, r.name, r.value])).toEqual([
      [2, "Email", "b2"],
      [1, "Full name", "a"],
    ]);
  });

  it("keeps the typed text of a row being edited and drops rows the sheet no longer has", () => {
    const edited: DetailRow = {
      ...row(1, "Phone", "old"),
      value: "typed",
    };
    const out = resyncRows(
      [edited, row(2, "Gone", "")],
      [{ name: "Phone", value: "new" }],
      nextId,
    );
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: 1,
      value: "typed",
      saved: { name: "Phone", value: "new" },
    });
  });

  it("keeps rows not written yet at the end", () => {
    const unsaved = row(7, "Draft", "", null);
    const out = resyncRows(
      [row(1, "Phone", ""), unsaved],
      [{ name: "Phone", value: "" }],
      nextId,
    );
    expect(out.map((r) => r.id)).toEqual([1, 7]);
  });
});
