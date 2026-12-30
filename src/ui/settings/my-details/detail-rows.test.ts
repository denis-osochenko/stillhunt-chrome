import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import type { PendingDetail } from "@/service/contract/snapshot";
import {
  adopt,
  isEmptyNew,
  newRow,
  standing,
  withWaiting,
  type Row,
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

const waits = { waits: true, seen: true };
const rename = (id: string, name: string, text: string): PendingDetail => ({
  id,
  change: { kind: "set", name, field: "name", text },
});
const restore = (after: string | null): PendingDetail => ({
  id: "r",
  change: {
    kind: "restore",
    name: "Phone",
    value: "1",
    after,
    offset: 1,
    row: 1,
    twins: 0,
  },
});

describe("a row whose name is under way", () => {
  const naming = { id: "a", name: "Mobile", value: null, ...waits };

  it("is tied to the name in the sheet: a row that has the new one is another", () => {
    const ours = { ...newRow(1, email), name: "Mobile", naming };
    const next = take([ours], [email, { name: "Mobile", value: "theirs" }]);
    expect(next.map((r) => [r.id === 1, r.name, r.value])).toEqual([
      [true, "Mobile", "a@b.test"],
      [false, "Mobile", "theirs"],
    ]);
  });

  it("stays when its old name is gone: the rename may have been made", () => {
    const ours = { ...newRow(1, email), name: "Mobile", naming };
    expect(take([ours], [github]).map((r) => r.name)).toEqual([
      "GitHub",
      "Mobile",
    ]);
  });
});

describe("withWaiting", () => {
  const rows = [newRow(1, email), newRow(2, github)];
  const show = (r: readonly Row[], p: readonly PendingDetail[]) =>
    withWaiting(r, p, nextId);

  it("shows a rename in the row it is for, but not over text that is being typed", () => {
    const [row] = show(rows, [rename("a", "email", "Mail")]);
    expect(row).toMatchObject({
      id: 1,
      name: "Mail",
      saved: email,
      naming: { id: "a", name: "Mail", value: null },
    });
    const typed = [{ ...newRow(1, email), name: "M" }];
    expect(show(typed, [rename("a", "Email", "Mail")])[0]).toMatchObject({
      name: "M",
      naming: { name: "Mail" },
    });
  });

  it("a new detail and an Undo are rows that are not in the sheet yet", () => {
    const next = show(rows, [
      { id: "n", change: { kind: "add", name: "Site", value: "s" } },
      restore("Email"),
    ]);
    expect(next.slice(2)).toMatchObject([
      { name: "Site", value: "s", saved: null, naming: { id: "n" } },
      { name: "Phone", value: "1", saved: null, after: "Email" },
    ]);
  });

  it.each([
    ["Email", ["Email", "Phone", "GitHub"]],
    [null, ["Phone", "Email", "GitHub"]],
    ["Gone", ["Email", "GitHub", "Phone"]],
  ])("a row that Undo puts back after %j has its place", (after, names) => {
    const next = take(show(rows, [restore(after)]), [email, github]);
    expect(next.map((r) => r.name)).toEqual(names);
  });

  it("knows its own changes, and leaves values and removals alone", () => {
    const once = show(rows, [rename("a", "Email", "Mail")]);
    const again = show(once, [
      rename("a", "Email", "Mail"),
      { id: "v", change: { kind: "remove", name: "GitHub" } },
      {
        id: "w",
        change: { kind: "set", name: "GitHub", field: "value", text: "x" },
      },
    ]);
    expect(again).toEqual(once);
  });
});

describe("standing", () => {
  const naming = { id: "a", name: "X", value: null, waits: false };
  const error = { code: "Duplicate", message: "Taken." } as const;
  const pending = [rename("a", "Email", "X")];

  it("believes only the worker's record", () => {
    const seen = { ...naming, seen: true };
    expect(standing(seen, [], [{ id: "a" }])).toBe("written");
    expect(standing(seen, [], [{ id: "a", error }])).toEqual({
      refused: error,
    });
    expect(standing(seen, pending, [{ id: "b" }])).toBe("waits");
    expect(standing(seen, [], [{ id: "b" }])).toBe("doubt");
  });

  it("a copy from before the change says nothing", () => {
    expect(standing({ ...naming, seen: false }, [], [])).toBe("unknown");
  });
});
