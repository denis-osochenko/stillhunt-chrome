import { describe, expect, it } from "vitest";
import {
  applyDetailChange,
  detailsOf,
  nameProblem,
  parseDetails,
  PREDEFINED_DETAILS,
  valueProblem,
  type RemovedDetail,
} from "./details";

const empty = PREDEFINED_DETAILS.map((name) => ({ name, value: "" }));

describe("detailsOf", () => {
  it("reads a missing or completely blank tab as the predefined names without values", () => {
    expect(PREDEFINED_DETAILS).toEqual([
      "Full name",
      "Email",
      "Phone",
      "LinkedIn",
      "GitHub",
      "Website",
    ]);
    for (const table of [undefined, [], [[]], [["", " "], [null]]])
      expect(detailsOf(table)).toEqual(empty);
  });

  it("reads a header-only tab as an empty list: the user removed every detail", () => {
    expect(detailsOf([["Name", "Value"]])).toEqual([]);
  });
});

describe("parseDetails", () => {
  it("keeps the row order, skips rows without a name and lets the first of two equal names count", () => {
    expect(
      parseDetails([
        ["Name", "Value"],
        ["Phone", "+48 555"],
        ["", "no name"],
        ["  ", ""],
        [],
        [" GitHub ", "first"],
        ["git  hub", "another name"],
        ["GITHUB", "second"],
        ["Email"],
      ]),
    ).toEqual([
      { name: "Phone", value: "+48 555" },
      { name: "GitHub", value: "first" },
      { name: "git  hub", value: "another name" },
      { name: "Email", value: "" },
    ]);
  });

  it("keeps a value exactly as the sheet holds it", () => {
    const values = [" =1+1 ", "0048", "a\nb", "“x”"];
    expect(
      parseDetails([["Name", "Value"], ...values.map((v, i) => [`n${i}`, v])]),
    ).toEqual(values.map((value, i) => ({ name: `n${i}`, value })));
  });

  it("finds the columns by their header, else takes A and B", () => {
    expect(
      parseDetails([
        ["Note", "value ", "NAME"],
        ["n", "v", "Phone"],
      ]),
    ).toEqual([{ name: "Phone", value: "v" }]);
    expect(
      parseDetails([
        ["Label", "Value"],
        ["Phone", "v"],
      ]),
    ).toEqual([{ name: "Phone", value: "v" }]);
    expect(parseDetails([[], ["Phone", "v"]])).toEqual([
      { name: "Phone", value: "v" },
    ]);
  });
});

describe("nameProblem", () => {
  const others = [{ name: "GitHub", value: "" }];
  it("asks for a name", () => {
    for (const n of ["", "  ", "\u200B"])
      expect(nameProblem(n, others)).toBe("Give this detail a name.");
  });
  it("refuses a used name ignoring case and extra spaces, quoting the one in the list", () => {
    expect(nameProblem("  GITHUB ", others)).toBe(
      "“GitHub” is already in the list.",
    );
    expect(nameProblem("full  NAME", [{ name: "Full name", value: "" }])).toBe(
      "“Full name” is already in the list.",
    );
  });
  it("takes up to 40 characters", () => {
    expect(nameProblem(` ${"a".repeat(40)} `, others)).toBeNull();
    expect(nameProblem("a".repeat(41), others)).toBe(
      "Keep the name to 40 characters.",
    );
  });
});

it("valueProblem takes up to 500 characters and any text", () => {
  expect(valueProblem("")).toBeNull();
  expect(valueProblem("x".repeat(500))).toBeNull();
  expect(valueProblem("x".repeat(501))).toBe(
    "Keep the value to 500 characters.",
  );
});

describe("applyDetailChange", () => {
  const list = [
    { name: "A", value: "1" },
    { name: "B", value: "2" },
    { name: "C", value: "3" },
  ];
  const removed = (over: Partial<RemovedDetail> = {}): RemovedDetail => ({
    name: "X",
    value: "9",
    after: "A",
    gap: 1,
    cells: [],
    ...over,
  });
  const names = (l: { name: string }[]) => l.map((d) => d.name).join("");

  it("adds, renames, sets, removes", () => {
    expect(
      applyDetailChange(list, { kind: "add", name: "D", value: "4" }),
    ).toEqual([...list, { name: "D", value: "4" }]);
    expect(
      applyDetailChange(list, { kind: "rename", name: "b", to: "Z" })[1],
    ).toEqual({ name: "Z", value: "2" });
    expect(
      applyDetailChange(list, { kind: "setValue", name: "B", value: "" })[1],
    ).toEqual({ name: "B", value: "" });
    expect(names(applyDetailChange(list, { kind: "remove", name: "B" }))).toBe(
      "AC",
    );
  });

  it("restores below the detail it followed, first, or last when that one is gone", () => {
    const at = (after: string | null) =>
      names(
        applyDetailChange(list, {
          kind: "restore",
          removed: removed({ after }),
        }),
      );
    expect(at("A")).toBe("AXBC");
    expect(at(null)).toBe("XABC");
    expect(at("gone")).toBe("ABCX");
  });

  it("changes nothing for a detail that is not there, or one already added", () => {
    expect(
      applyDetailChange(list, { kind: "rename", name: "Q", to: "Z" }),
    ).toEqual(list);
    expect(applyDetailChange(list, { kind: "remove", name: "Q" })).toEqual(
      list,
    );
    expect(
      applyDetailChange(list, { kind: "add", name: "a", value: "4" }),
    ).toEqual(list);
  });
});
