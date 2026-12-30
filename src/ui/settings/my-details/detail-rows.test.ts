import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import {
  adopt,
  isEmptyNew,
  newRow,
  type Row,
  withoutName,
} from "./detail-rows";

const email = { name: "Email", value: "a@b.test" };
const github = { name: "GitHub", value: "gh/ann" };
let ids = 100;
const nextId = () => ++ids;
const take = (rows: readonly Row[], list: Parameters<typeof adopt>[1]) =>
  adopt(rows, list, nextId);

describe("adopt", () => {
  it("makes a row per detail, in the list's order, with ids of their own", () => {
    const rows = take([], [email, github]);
    expect(rows.map((r) => [r.name, r.value, r.error, r.wrong])).toEqual([
      ["Email", "a@b.test", "", null],
      ["GitHub", "gh/ann", "", null],
    ]);
    expect(new Set(rows.map((r) => r.id)).size).toBe(2);
  });

  it("keeps the row of a detail that moved, or whose name changed only in case", () => {
    const rows = [newRow(1, email), newRow(2, github)];
    const next = take(rows, [{ name: "github", value: "new" }, email]);
    expect(next.map((r) => r.id)).toEqual([2, 1]);
    expect(next[0]).toMatchObject({ name: "github", value: "new" });
  });

  it("never replaces unsaved text, field by field", () => {
    const typed = { ...newRow(1, email), name: "E-mail" };
    const [row] = take([typed], [{ name: "Email", value: "new" }]);
    expect(row).toMatchObject({
      id: 1,
      saved: { name: "Email", value: "new" },
      name: "E-mail",
      value: "new",
    });
  });

  it("drops a saved row that is gone, also with unsaved text", () => {
    const typed = { ...newRow(1, email), value: "typing" };
    expect(take([typed], [github]).map((r) => r.name)).toEqual(["GitHub"]);
  });

  it("keeps rows that are not in the sheet yet at the end, with their error", () => {
    const fresh: Row = { ...newRow(7), name: "X", error: "No.", wrong: "name" };
    const next = take([fresh, newRow(1, email)], [email, github]);
    expect(next.map((r) => r.id)).toEqual([1, must(next[1]).id, 7]);
    expect(next[2]).toEqual(fresh);
  });
});

describe("isEmptyNew", () => {
  it("is a new row nobody typed in", () => {
    expect(isEmptyNew(newRow(1))).toBe(true);
    expect(isEmptyNew({ ...newRow(1), name: "  ", value: " " })).toBe(true);
    expect(isEmptyNew({ ...newRow(1), value: "x" })).toBe(false);
    expect(isEmptyNew(newRow(1, { name: "A", value: "" }))).toBe(false);
  });
});

describe("withoutName: the change that named a row was refused", () => {
  const rows = [
    newRow(1, { name: "GitHub", value: "old" }),
    { ...newRow(2, { name: "Mobile", value: "old" }), value: "half a val" },
  ];

  it("a refused rename gives the row its old name, and its typed text stays", () => {
    const [row, ...others] = withoutName(rows.slice(1), "mobile", "Phone");
    expect(others).toEqual([]);
    expect(row).toMatchObject({
      id: 2,
      name: "Phone",
      value: "half a val",
      saved: { name: "Phone", value: "old" },
    });
  });

  it("a name being typed stays too", () => {
    const typed = [{ ...must(rows[1]), name: "Cell" }];
    expect(withoutName(typed, "Mobile", "Phone")[0]?.name).toBe("Cell");
  });

  it("a row that already shows the old name joins the renamed one", () => {
    expect(withoutName(rows, "Mobile", "GitHub").map((r) => r.id)).toEqual([2]);
  });

  it("a refused new detail or Undo has no row", () => {
    expect(withoutName(rows, "Mobile", "Mobile").map((r) => r.id)).toEqual([1]);
  });

  it("without such a row nothing changes", () => {
    expect(withoutName(rows, "Site", "Email")).toEqual(rows);
  });
});
