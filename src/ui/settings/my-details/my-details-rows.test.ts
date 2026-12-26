import { describe, expect, it } from "vitest";
import type { Detail } from "@/tracker/details";
import {
  GIVE_NAME,
  newRow,
  namesOthers,
  nameProblem,
  resyncRows,
  restoreIndex,
  valueProblem,
  type DetailRow,
  valueChanged,
} from "./my-details-rows";
import { fold } from "@/tracker/keys";

const row = (
  id: number,
  name: string,
  value: string,
  saved: Detail | null = { name, value },
): DetailRow => newRow(id, name, value, saved);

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

describe("resyncRows while a write is in flight", () => {
  const ids = () => {
    let n = 100;
    return () => n++;
  };

  it("a renamed row keeps its id and text when the snapshot already shows the new name", () => {
    // The worker publishes the renamed list before it answers the rename.
    const flight: DetailRow = {
      ...row(1, "Mobile", "2", { name: "Phone", value: "1" }),
      pending: ["Phone", "Mobile"],
    };
    const out = resyncRows([flight], [{ name: "Mobile", value: "1" }], ids());
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: 1, name: "Mobile", value: "2" });
  });

  it("a new detail whose add is in flight is not shown twice", () => {
    const flight: DetailRow = {
      ...row(2, "Portfolio", "", null),
      pending: ["Portfolio"],
    };
    const out = resyncRows(
      [row(1, "Phone", "1"), flight],
      [
        { name: "Phone", value: "1" },
        { name: "Portfolio", value: "" },
      ],
      ids(),
    );
    expect(out.map((r) => r.id)).toEqual([1, 2]);
    expect(out.filter((r) => fold(r.name) === "portfolio")).toHaveLength(1);
  });

  it("a row in flight that the snapshot does not show yet keeps its place", () => {
    const flight: DetailRow = { ...row(2, "Email", ""), pending: ["Email"] };
    const out = resyncRows(
      [row(1, "Full name", "A"), flight, row(3, "Phone", "1")],
      [
        { name: "Full name", value: "A" },
        { name: "Phone", value: "1" },
      ],
      ids(),
    );
    expect(out.map((r) => r.id)).toEqual([1, 2, 3]);
  });

  it("a row that is only in flight for a value keeps the sheet's name in its place", () => {
    const flight: DetailRow = {
      ...row(1, "Phone", "NEW", { name: "Phone", value: "1" }),
      pending: ["Phone"],
    };
    const out = resyncRows([flight], [{ name: "Phone", value: "1" }], ids());
    expect(out).toHaveLength(1);
    expect(out[0]).toBe(flight);
  });
});

describe("valueChanged", () => {
  it("is false for a multi-line value whose text did not change", () => {
    const r = row(1, "Addr", "l1\nl2", { name: "Addr", value: "l1\nl2" });
    expect(valueChanged(r)).toBe(false);
    const cleaned = row(2, "Addr", "l1 l2", { name: "Addr", value: "l1\nl2" });
    expect(valueChanged(cleaned)).toBe(false);
  });
});

describe("resyncRows: the sheet's value for a row whose name is being edited", () => {
  it("takes the sheet's newer value when only the name was typed", () => {
    const edited: DetailRow = { ...row(1, "Phone", "1"), name: "Mobile" };
    const out = resyncRows([edited], [{ name: "Phone", value: "2" }], () => 99);
    expect(out[0]).toMatchObject({
      id: 1,
      name: "Mobile",
      value: "2",
      saved: { name: "Phone", value: "2" },
    });
  });

  it("keeps the typed value when only the value was typed, and takes the sheet's name", () => {
    const edited: DetailRow = { ...row(1, "Phone", "1"), value: "typed" };
    const out = resyncRows([edited], [{ name: "Phone", value: "2" }], () => 99);
    expect(out[0]).toMatchObject({ id: 1, name: "Phone", value: "typed" });
  });
});

describe("resyncRows while a removal is in flight", () => {
  const removing = (id: number, name: string, value: string): DetailRow => ({
    ...row(id, name, value),
    pending: [name],
    removing: true,
  });

  it("does not let a removal in flight take a same-named row the snapshot still shows", () => {
    const out = resyncRows(
      [removing(1, "Phone", "1"), row(2, "Phone", "2")],
      [{ name: "Phone", value: "2" }],
      () => 99,
    );
    expect(out.map((r) => r.id)).toEqual([1, 2]);
    expect(out[1]).toMatchObject({ id: 2, value: "2" });
  });

  it("keeps the row being removed while the sheet still shows its detail", () => {
    const out = resyncRows(
      [removing(1, "Phone", "1")],
      [{ name: "Phone", value: "1" }],
      () => 99,
    );
    expect(out.map((r) => r.id)).toEqual([1]);
  });
});
