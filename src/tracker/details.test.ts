import { describe, expect, it } from "vitest";
import {
  cleanDetailText,
  detailColumns,
  detailNameProblem,
  detailRows,
  detailValueProblem,
  overlayDetail,
  parseDetails,
  PREDEFINED_DETAILS,
  predefinedDetails,
  seedDetailsTable,
  type Detail,
} from "./details";

const d = (name: string, value = ""): Detail => ({ name, value });

describe("the My details tab", () => {
  it("starts with the predefined names, in the PRD's order, without values", () => {
    expect([...PREDEFINED_DETAILS]).toEqual([
      "Full name",
      "Email",
      "Phone",
      "LinkedIn",
      "GitHub",
      "Website",
    ]);
    expect(parseDetails(seedDetailsTable())).toEqual(predefinedDetails());
  });

  it("a blank tab is null, a header-only one an empty list", () => {
    expect(parseDetails([])).toBeNull();
    expect(parseDetails([["", null], [" "]])).toBeNull();
    expect(parseDetails([["Name", "Value"]])).toEqual([]);
  });

  it("skips rows without a name and repeated names, whatever their case and spaces", () => {
    const table = [
      ["Name", "Value"],
      ["Full name", " Alex "],
      ["", "lost"],
      ["full  NAME", "second"],
      ["Phone"],
    ];
    expect(detailRows(table)).toEqual([
      { name: "Full name", value: "Alex", rowIndex: 1 },
      { name: "Phone", value: "", rowIndex: 4 },
    ]);
  });

  it("finds moved columns by their header, else takes A and B", () => {
    expect(detailColumns([["Note", "value", "NAME"]])).toEqual({
      name: 2,
      value: 1,
    });
    expect(detailColumns([["What", "Value"]])).toEqual({ name: 0, value: 1 });
    expect(detailColumns([])).toEqual({ name: 0, value: 1 });
  });
});

describe("what the user types", () => {
  it("is trimmed and put on one line", () => {
    expect(cleanDetailText("  a \r\n b\nc ")).toBe("a b c");
  });

  it("a name is required, up to 40 characters, and not used yet", () => {
    expect(detailNameProblem(" \u00A0", [])).toBe("Give this detail a name.");
    expect(detailNameProblem("x".repeat(40), [])).toBeNull();
    expect(detailNameProblem("x".repeat(41), [])).toBe(
      "A name can have up to 40 characters.",
    );
    expect(detailNameProblem(" git  hub", ["Phone", "Git Hub"])).toBe(
      "“Git Hub” is already in the list.",
    );
  });

  it("a value can have up to 500 characters", () => {
    expect(detailValueProblem(` ${"x".repeat(500)} `)).toBeNull();
    expect(detailValueProblem("x".repeat(501))).toBe(
      "A value can have up to 500 characters.",
    );
  });
});

describe("overlayDetail", () => {
  const list = [d("A", "1"), d("B", "2"), d("C", "3")];

  it("applies each kind of change", () => {
    expect(overlayDetail(list, { kind: "add", name: "D", value: "4" })).toEqual(
      [...list, d("D", "4")],
    );
    expect(overlayDetail(list, { kind: "rename", name: "b", to: "Z" })).toEqual(
      [d("A", "1"), d("Z", "2"), d("C", "3")],
    );
    expect(
      overlayDetail(list, { kind: "setValue", name: "C", value: "" }),
    ).toEqual([d("A", "1"), d("B", "2"), d("C")]);
    expect(overlayDetail(list, { kind: "remove", name: "a" })).toEqual([
      d("B", "2"),
      d("C", "3"),
    ]);
  });

  it("restores below the detail it followed, else first or last", () => {
    const at = (after: string | null) =>
      overlayDetail(list, {
        kind: "restore",
        detail: { ...d("N", "9"), after },
      }).map((x) => x.name);
    expect(at("A")).toEqual(["A", "N", "B", "C"]);
    expect(at(null)).toEqual(["N", "A", "B", "C"]);
    expect(at("gone")).toEqual(["A", "B", "C", "N"]);
  });

  it.each([
    { kind: "add", name: " a ", value: "x" },
    { kind: "rename", name: "A", to: "b" },
    { kind: "rename", name: "gone", to: "x" },
    { kind: "setValue", name: "gone", value: "x" },
    { kind: "remove", name: "gone" },
    { kind: "restore", detail: { name: "B", value: "x", after: null } },
  ] as const)("skips one that does not apply: $kind", (change) => {
    expect(overlayDetail(list, change)).toEqual(list);
  });

  it("a rename may change only the case", () => {
    expect(overlayDetail(list, { kind: "rename", name: "A", to: "a" })).toEqual(
      [d("a", "1"), d("B", "2"), d("C", "3")],
    );
  });
});
