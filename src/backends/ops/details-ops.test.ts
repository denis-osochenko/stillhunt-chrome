import { describe, expect, it } from "vitest";
import {
  parseDetails,
  PREDEFINED_DETAILS,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import type { TrackerErrorCode } from "@/errors";
import { applyDetailsEdit, changeDetail } from "./details-ops";

const H = ["Name", "Value"];
const table = (): Cell[][] => [
  [...H],
  ["Email", "a@b.example"],
  ["GitHub", "gh"],
  ["Phone", "+48"],
];
const SEED = [H, ...PREDEFINED_DETAILS.map((n) => [n, ""])];

const set = (
  name: string,
  field: "name" | "value",
  text: string,
): DetailChange => ({ kind: "set", name, field, text });
const back = (over: Partial<RemovedDetail> = {}): DetailChange => ({
  kind: "restore",
  name: "New",
  value: "v",
  after: null,
  offset: 1,
  row: 1,
  twins: 0,
  ...over,
});
const names = (t: Cell[][] | undefined) => parseDetails(t).map((d) => d.name);

describe("changeDetail on a missing or blank tab", () => {
  describe.each<[string, Cell[][] | undefined]>([
    ["missing", undefined],
    ["blank", [["", " "], [null]]],
  ])("%s", (_, blank) => {
    it("set seeds the tab with the new text", () => {
      const res = changeDetail(blank, set("phone", "value", " +48 555 "));
      const expected = SEED.map((r) =>
        r[0] === "Phone" ? ["Phone", "+48 555"] : r,
      );
      expect(res.edit).toEqual({ kind: "seed", table: expected });
      expect(res.details).toEqual(parseDetails(expected));
    });

    it("a rename seeds the tab with the new name in its place", () => {
      expect(
        changeDetail(blank, set("GitHub", "name", "GitLab")).details.map(
          (d) => d.name,
        ),
      ).toEqual([
        "Full name",
        "Email",
        "Phone",
        "LinkedIn",
        "GitLab",
        "Website",
      ]);
    });

    it("a set that changes nothing writes nothing", () => {
      expect(changeDetail(blank, set("Phone", "value", "")).edit).toEqual({
        kind: "none",
      });
    });

    it("add seeds the tab plus one row", () => {
      expect(
        changeDetail(blank, { kind: "add", name: "Blog", value: "b" }).edit,
      ).toEqual({ kind: "seed", table: [...SEED, ["Blog", "b"]] });
    });

    it("remove seeds the tab without the row and tells what was removed", () => {
      const res = changeDetail(blank, { kind: "remove", name: "Email" });
      expect(res.edit).toEqual({
        kind: "seed",
        table: SEED.filter((r) => r[0] !== "Email"),
      });
      expect(res.attempt?.removed).toEqual({
        name: "Email",
        value: "",
        after: "Full name",
        offset: 1,
        row: 2,
        twins: 0,
      });
    });

    it("restore gives a predefined name its value back", () => {
      const res = changeDetail(blank, back({ name: "email", value: "x" }));
      expect(res.edit).toEqual({
        kind: "seed",
        table: SEED.map((r) => (r[0] === "Email" ? ["Email", "x"] : r)),
      });
    });

    it("restore puts another name in its place", () => {
      const res = changeDetail(blank, back({ after: "Email" }));
      expect(res.edit.kind).toBe("seed");
      expect(res.details.map((d) => d.name).slice(0, 4)).toEqual([
        "Full name",
        "Email",
        "New",
        "Phone",
      ]);
    });
  });
});

describe("changeDetail on a tab with a header", () => {
  it("set writes the one cell of the row that has the name", () => {
    expect(changeDetail(table(), set(" github ", "value", " x ")).edit).toEqual(
      { kind: "cell", row: 2, column: 1, text: "x" },
    );
    expect(changeDetail(table(), set("GitHub", "name", "GitLab"))).toEqual({
      edit: { kind: "cell", row: 2, column: 0, text: "GitLab" },
      attempt: { value: "gh" },
      details: [
        { name: "Email", value: "a@b.example" },
        { name: "GitLab", value: "gh" },
        { name: "Phone", value: "+48" },
      ],
    });
  });

  it("set of the text the cell holds writes nothing", () => {
    expect(changeDetail(table(), set("GitHub", "value", "gh")).edit).toEqual({
      kind: "none",
    });
    expect(
      changeDetail([H, ["Pin", 7]], set("Pin", "value", "7")).edit,
    ).toEqual({ kind: "none" });
  });

  it("a value can be emptied", () => {
    expect(changeDetail(table(), set("GitHub", "value", " ")).edit).toEqual({
      kind: "cell",
      row: 2,
      column: 1,
      text: "",
    });
  });

  it("a rename may change only the case of its own name", () => {
    expect(changeDetail(table(), set("GitHub", "name", "github")).edit).toEqual(
      { kind: "cell", row: 2, column: 0, text: "github" },
    );
  });

  it("add goes below the last row that holds anything, ignored rows included", () => {
    const t = [...table(), ["", "no name"], ["", "", "own"], ["", ""]];
    const res = changeDetail(t, { kind: "add", name: " Blog ", value: "" });
    expect(res.edit).toEqual({ kind: "append", row: 6, cells: ["Blog", ""] });
    expect(res.details.at(-1)).toEqual({ name: "Blog", value: "" });
  });

  it("places cells by the tab's own columns", () => {
    const t = [
      ["Note", "Value", "Name"],
      ["n", "1", "A"],
    ];
    expect(changeDetail(t, set("A", "value", "2")).edit).toEqual({
      kind: "cell",
      row: 1,
      column: 1,
      text: "2",
    });
    expect(
      changeDetail(t, { kind: "add", name: "B", value: "3" }).edit,
    ).toEqual({ kind: "append", row: 2, cells: ["", "3", "B"] });
  });

  it("remove deletes the row and tells its place", () => {
    const t = [H, ["Email", "e"], ["", "ignored"], ["GitHub", "gh"]];
    expect(changeDetail(t, { kind: "remove", name: "github" })).toEqual({
      edit: { kind: "delete", row: 3 },
      details: [{ name: "Email", value: "e" }],
      attempt: {
        value: "gh",
        removed: {
          name: "GitHub",
          value: "gh",
          after: "Email",
          offset: 2,
          row: 3,
          twins: 0,
        },
      },
    });
    expect(
      changeDetail(t, { kind: "remove", name: "Email" }).attempt?.removed,
    ).toMatchObject({ after: null, offset: 1, row: 1 });
  });

  it("removing the last detail leaves none, not the predefined names", () => {
    expect(
      changeDetail([H, ["Email", ""]], { kind: "remove", name: "Email" })
        .details,
    ).toEqual([]);
  });

  it("the second of two equal names is listed once the first is removed", () => {
    const t = [H, ["GitHub", "1"], ["github", "2"]];
    expect(changeDetail(t, { kind: "remove", name: "GitHub" }).details).toEqual(
      [{ name: "github", value: "2" }],
    );
  });

  it("does not change the table it was given", () => {
    const t = table();
    for (const c of [
      set("GitHub", "value", "x"),
      { kind: "add", name: "B", value: "" },
      { kind: "remove", name: "GitHub" },
      back(),
    ] as DetailChange[])
      changeDetail(t, c);
    expect(t).toEqual(table());
  });
});

describe("the place of a restore", () => {
  it.each<[string, Cell[][], Partial<RemovedDetail>, number]>([
    ["under the detail above it", table(), { after: "GitHub", row: 9 }, 3],
    [
      "follows a detail that moved",
      [H, ["GitHub"], ["Email"], ["Phone"]],
      { after: "GitHub", offset: 1, row: 3 },
      2,
    ],
    [
      "across ignored rows",
      [H, ["Email"], ["", "x"], ["", "y"], ["Phone"]],
      { after: "Email", offset: 3 },
      4,
    ],
    ["first", table(), { after: null, offset: 1 }, 1],
    ["first, below an ignored row", table(), { after: null, offset: 2 }, 2],
    [
      "its old row when the one above is gone",
      table(),
      { after: "X", row: 2 },
      2,
    ],
    ["never past the end", table(), { after: "Phone", offset: 9 }, 4],
    ["never past the end by its old row", table(), { after: "X", row: 99 }, 4],
    ["an empty list", [H], { after: "X", row: 5 }, 1],
  ])("%s", (_, t, over, row) => {
    const { edit } = changeDetail(t, back(over));
    expect(edit).toEqual({ kind: "insert", row, cells: ["New", "v"] });
  });

  it("carries the backend's row data", () => {
    expect(changeDetail(table(), back({ data: "[1]" })).edit).toMatchObject({
      kind: "insert",
      data: "[1]",
    });
  });

  it("undoes a removal exactly", () => {
    const t = [H, ["Email", "e"], ["", "x"], ["GitHub", "gh"], ["Phone", "p"]];
    const res = changeDetail(t, { kind: "remove", name: "GitHub" });
    const without = applyDetailsEdit(t, res.edit);
    expect(names(without)).toEqual(["Email", "Phone"]);
    const undo = changeDetail(without, {
      kind: "restore",
      ...(res.attempt?.removed as RemovedDetail),
    });
    expect(applyDetailsEdit(without, undo.edit)).toEqual(t);
  });
});

describe("a change whose answer was lost", () => {
  /** The change on the tab it already changed. */
  const again = (t: Cell[][], change: DetailChange) => {
    const first = changeDetail(t, change);
    const now = applyDetailsEdit(t, first.edit);
    return { now, retry: () => changeDetail(now, change, first.attempt) };
  };

  it.each<[string, Cell[][], DetailChange]>([
    ["a new value", table(), set("GitHub", "value", "x")],
    ["a rename", table(), set("GitHub", "name", "Code")],
    ["a rename in case only", table(), set("GitHub", "name", "GITHUB")],
    [
      "a rename that uncovered the same name",
      [H, ["GitHub", "gh"], ["GitHub", "old"]],
      set("GitHub", "name", "Code"),
    ],
    ["a new detail", table(), { kind: "add", name: "Site", value: "s" }],
    ["a removal", table(), { kind: "remove", name: "GitHub" }],
    [
      "a removal that uncovered the same name",
      [H, ["GitHub", "gh"], ["Email", "e"], ["GitHub", "old"]],
      { kind: "remove", name: "GitHub" },
    ],
    ["an Undo", table(), back()],
  ])("%s is made once", (_, t, change) => {
    const { now, retry } = again(t, change);
    expect(retry()).toEqual({
      edit: { kind: "none" },
      details: parseDetails(now),
    });
  });

  it.each<[string, DetailChange]>([
    ["a rename", set("GitHub", "name", "Code")],
    ["a new detail", { kind: "add", name: "Site", value: "s" }],
    ["a removal", { kind: "remove", name: "GitHub" }],
  ])("%s that never arrived is made by the next try", (_, change) => {
    const { edit, attempt } = changeDetail(table(), change);
    expect(changeDetail(table(), change, attempt).edit).toEqual(edit);
  });

  it("a removal does not take a row that was added again with another value", () => {
    const change: DetailChange = { kind: "remove", name: "GitHub" };
    const { attempt } = changeDetail(table(), change);
    const now = [H, ["Email", "a@b.example"], ["GitHub", "new"]];
    expect(() => changeDetail(now, change, attempt)).toThrow(
      "“GitHub” has another value now, so it was not removed.",
    );
  });

  it("another row with the new name is not taken for the renamed one", () => {
    const change = set("GitHub", "name", "Code");
    const { attempt } = changeDetail(table(), change);
    const theirs = [H, ["Email", "a@b.example"], ["Code", "precious"]];
    expect(() => changeDetail(theirs, change, attempt)).toThrow(
      "“GitHub” is no longer in your sheet.",
    );
  });
});

describe("Undo when the name is in the tab", () => {
  it("of a removal that never happened writes nothing", () => {
    expect(
      changeDetail(table(), back({ name: "GitHub", value: "gh" })).edit,
    ).toEqual({ kind: "none" });
  });

  it("is refused when the name was given to something else meanwhile", () => {
    expect(() =>
      changeDetail(table(), back({ name: "GitHub", value: "mine" })),
    ).toThrow("“GitHub” is already in the list.");
  });

  it("puts the first of two equal names back before the second", () => {
    const t = [H, ["GitHub", "g"], ["Email", "e"], ["GitHub", "old"]];
    const res = changeDetail(t, { kind: "remove", name: "GitHub" });
    const without = applyDetailsEdit(t, res.edit);
    const undo = changeDetail(without, {
      kind: "restore",
      ...(res.attempt?.removed as RemovedDetail),
    });
    expect(applyDetailsEdit(without, undo.edit)).toEqual(t);
  });
});

describe("refusals", () => {
  it.each<[string, DetailChange, TrackerErrorCode, string]>([
    [
      "an empty name",
      set("GitHub", "name", " "),
      "SchemaInvalid",
      "Give this detail a name.",
    ],
    [
      "a new detail without a name",
      { kind: "add", name: "", value: "x" },
      "SchemaInvalid",
      "Give this detail a name.",
    ],
    [
      "a long name",
      { kind: "add", name: "n".repeat(41), value: "" },
      "SchemaInvalid",
      "A name can have up to 40 characters.",
    ],
    [
      "a long value",
      set("GitHub", "value", "v".repeat(501)),
      "SchemaInvalid",
      "A value can have up to 500 characters.",
    ],
    [
      "a taken name",
      set("GitHub", "name", " eMAIL"),
      "Duplicate",
      "“eMAIL” is already in the list.",
    ],
    [
      "adding a taken name",
      { kind: "add", name: "phone", value: "" },
      "Duplicate",
      "“phone” is already in the list.",
    ],
    [
      "a set of a name that is gone",
      set("Website", "value", "x"),
      "RowNotFound",
      "“Website” is no longer in your sheet.",
    ],
    [
      "a removal of a name that is gone",
      { kind: "remove", name: "Website" },
      "RowNotFound",
      "“Website” is no longer in your sheet.",
    ],
  ])("%s", (_, change, code, message) => {
    expect(() => changeDetail(table(), change)).toThrowError(
      expect.objectContaining({ code, message }) as Error,
    );
  });

  it("a taken predefined name is refused on a missing tab too", () => {
    expect(() =>
      changeDetail(undefined, { kind: "add", name: "phone", value: "" }),
    ).toThrowError(expect.objectContaining({ code: "Duplicate" }) as Error);
  });
});
