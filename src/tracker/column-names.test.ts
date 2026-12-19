import { describe, expect, it } from "vitest";
import { columnNames } from "./column-names";

describe("columnNames", () => {
  it("maps standard columns by canonical name and user columns by parsed name", () => {
    const m = columnNames([
      "company",
      " Title ",
      "Foo",
      "Status",
      "Foo",
      "",
      "Foo",
      "Bar",
    ]);
    expect([...m]).toEqual([
      ["Company", 0],
      ["Title", 1],
      ["Foo", 2],
      ["Status", 3],
      ["Foo (2)", 4],
      ["Foo (3)", 6],
      ["Bar", 7],
    ]);
  });

  it("keeps the first of a repeated standard header", () => {
    const m = columnNames(["Notes", "Notes"]);
    expect([...m]).toEqual([["Notes", 0]]);
  });
});
