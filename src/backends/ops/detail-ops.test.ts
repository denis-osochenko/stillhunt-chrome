import { describe, expect, it } from "vitest";
import {
  DETAIL_TEXT,
  parseDetails,
  SEED_DETAIL_NAMES,
  type DetailChange,
} from "@/tracker/details";
import type { TrackerErrorCode } from "@/errors";
import type { Cell } from "@/tracker/parse";
import { must } from "@@/test/helpers/must";
import {
  applyDetailEdits,
  changeDetails,
  restorePlace,
  type DetailsOutcome,
} from "./detail-ops";

const TAB: Cell[][] = [
  ["Name", "Value", "Note"],
  ["Full name", "Alex Morgan"],
  ["", "orphan", "keep"],
  ["GitHub", "https://github.com/alex", "work"],
  ["github", "second"],
  ["Phone"],
];
const HEADER: Cell[] = ["Name", "Value"];
const BLANK_TABS: [string, Cell[][] | undefined][] = [
  ["missing", undefined],
  ["empty", []],
  ["blank", [["", " "], [], [null, "", "  "]]],
];

/**
 * Follows every row of `before` through the edits, without the code under test, and asserts that each cell
 * no edit names is the same afterwards (LLD §1 rule 3).
 */
function expectRestUntouched(
  before: Cell[][],
  { table, edits }: DetailsOutcome,
) {
  const rows = before.map((cells) => ({ cells, written: new Map() }));
  const blank = () => ({ cells: [] as Cell[], written: new Map() });
  for (const e of edits) {
    if (e.type === "insertRow") rows.splice(e.row, 0, blank());
    else if (e.type === "deleteRow") rows.splice(e.row, 1);
    else {
      while (rows.length <= e.row) rows.push(blank());
      const values =
        e.type === "write" ? e.values : e.cells.map((c) => c.value);
      values.forEach((v, i) => must(rows[e.row]).written.set(e.column + i, v));
    }
  }
  expect(table).toHaveLength(rows.length);
  rows.forEach(({ cells, written }, r) => {
    const after = must(table[r]);
    const width = Math.max(cells.length, after.length, ...written.keys());
    for (let c = 0; c <= width; c++) {
      const want: unknown = written.has(c) ? written.get(c) : cells[c];
      expect(after[c] ?? "", `row ${r}, column ${c}`).toBe(want ?? "");
    }
  });
}

/** Runs a change on a present tab and checks what holds for every kind. */
function run(table: Cell[][], change: DetailChange): DetailsOutcome {
  const before = structuredClone(table);
  const sent = structuredClone(change);
  const outcome = changeDetails(table, change);
  expect(table).toEqual(before);
  expect(change).toEqual(sent);
  expect(outcome.seeded).toBe(false);
  expectRestUntouched(before, outcome);
  return outcome;
}

function refused(
  table: Cell[][] | undefined,
  change: DetailChange,
  code: TrackerErrorCode,
  message: string,
) {
  const before = structuredClone(table);
  expect(() => changeDetails(table, change)).toThrow(
    expect.objectContaining({ code, message }),
  );
  expect(table).toEqual(before);
}

function removeFrom(table: Cell[][], name: string) {
  const outcome = run(table, { kind: "remove", name });
  return { ...outcome, removed: must(outcome.result.removed) };
}

describe("rename", () => {
  it("writes the name cell of the first row with the name, also when only the case changes", () => {
    const out = run(TAB, {
      kind: "rename",
      name: "full name",
      to: "Full Name",
    });
    expect(out.edits).toEqual([
      { type: "write", row: 1, column: 0, values: ["Full Name"] },
    ]);
    expect(out.result).toEqual({});
  });

  it("changes only the first of two rows with the name", () => {
    expect(
      run(TAB, { kind: "rename", name: "github", to: " Code " }).edits,
    ).toEqual([{ type: "write", row: 3, column: 0, values: ["Code"] }]);
    // The repeated row is no detail, so it does not stand in the way of a new spelling.
    expect(
      run(TAB, { kind: "rename", name: "github", to: "GITHUB" }).edits,
    ).toEqual([{ type: "write", row: 3, column: 0, values: ["GITHUB"] }]);
  });

  it("refuses another row's name, quoting that row's spelling", () => {
    refused(
      TAB,
      { kind: "rename", name: "Phone", to: " GITHUB " },
      "DetailExists",
      "“GitHub” is already in the list.",
    );
  });

  it("refuses a target that is gone, also when the new name is there", () => {
    refused(
      TAB,
      { kind: "rename", name: "Website", to: "Phone" },
      "DetailNotFound",
      "“Website” is no longer in your sheet.",
    );
  });

  it("writes nothing for the same text", () => {
    const out = run(TAB, { kind: "rename", name: "github", to: " GitHub " });
    expect(out.edits).toEqual([]);
    expect(out.table).toEqual(TAB);
  });
});

describe("setValue", () => {
  it.each(["+48 555 010 199", "0123", "=1+1", "2026-12-25", ""])(
    "writes %j as given into the value cell alone",
    (value) => {
      expect(
        run(TAB, { kind: "setValue", name: "github", value }).edits,
      ).toEqual([{ type: "write", row: 3, column: 1, values: [value] }]);
    },
  );

  it("writes column B of a row of one cell", () => {
    const out = run(TAB, {
      kind: "setValue",
      name: "Phone",
      value: "+48 555 010 199",
    });
    expect(out.edits).toEqual([
      { type: "write", row: 5, column: 1, values: ["+48 555 010 199"] },
    ]);
    expect(out.table[5]).toEqual(["Phone", "+48 555 010 199"]);
  });

  it("refuses a target that is gone", () => {
    refused(
      TAB,
      { kind: "setValue", name: "Website", value: "x" },
      "DetailNotFound",
      "“Website” is no longer in your sheet.",
    );
  });

  it("writes nothing for the same text", () => {
    expect(
      run(TAB, { kind: "setValue", name: "Full name", value: " Alex Morgan " })
        .edits,
    ).toEqual([]);
    expect(
      run(TAB, { kind: "setValue", name: "Phone", value: "" }).edits,
    ).toEqual([]);
  });
});

describe("add", () => {
  it("writes name and value after the last row that holds anything", () => {
    expect(
      run(TAB, { kind: "add", name: "Portfolio", value: "" }).edits,
    ).toEqual([
      { type: "write", row: 6, column: 0, values: ["Portfolio", ""] },
    ]);
    // Rows that only look used do not count.
    const trailing = [...TAB, [], ["", " "]];
    expect(
      run(trailing, { kind: "add", name: " Portfolio ", value: " x " }).edits,
    ).toEqual([
      { type: "write", row: 6, column: 0, values: ["Portfolio", "x"] },
    ]);
  });

  it.each([
    ["only a third-column cell", ["", "", "mine"]],
    ["no name", ["", "orphan"]],
  ])("lands below a last row with %s", (_, last) => {
    expect(
      run([HEADER, ["GitHub"], last], { kind: "add", name: "Blog", value: "b" })
        .edits,
    ).toEqual([{ type: "write", row: 3, column: 0, values: ["Blog", "b"] }]);
  });

  it("lands at index 1 on a header-only tab", () => {
    expect(
      run([HEADER], { kind: "add", name: "Blog", value: "b" }).table,
    ).toEqual([HEADER, ["Blog", "b"]]);
  });

  it("refuses an existing name", () => {
    refused(
      TAB,
      { kind: "add", name: "gitHUB", value: "x" },
      "DetailExists",
      "“GitHub” is already in the list.",
    );
  });
});

describe("remove", () => {
  it("deletes the first row of the name and answers with the row as deleted", () => {
    const { edits, removed } = removeFrom(TAB, "github");
    expect(edits).toEqual([{ type: "deleteRow", row: 3 }]);
    expect(removed).toEqual({
      name: "GitHub",
      value: "https://github.com/alex",
      row: 4,
      after: "Full name",
      extra: [{ value: "work" }],
      others: 1,
    });
  });

  it("leaves `extra` and `others` out when there are none, and `after` null for the first detail", () => {
    const { result } = changeDetails(TAB, {
      kind: "remove",
      name: "Full name",
    });
    expect(result).toStrictEqual({
      removed: { name: "Full name", value: "Alex Morgan", row: 2, after: null },
    });
  });

  it("skips ignored rows for `after`: no name, and a repeated name", () => {
    expect(removeFrom(TAB, "Phone").removed.after).toBe("GitHub");
    expect(
      removeFrom([HEADER, ["", "orphan"], ["GitHub"]], "GitHub").removed.after,
    ).toBeNull();
  });

  it("keeps the value untrimmed, the other cells as they are, and drops trailing blanks", () => {
    const table: Cell[][] = [
      HEADER,
      [" GitHub ", " a\nb ", "", 7, true, "", null],
    ];
    expect(removeFrom(table, "GitHub").removed).toStrictEqual({
      name: "GitHub",
      value: " a\nb ",
      row: 2,
      after: null,
      extra: [{ value: "" }, { value: 7 }, { value: true }],
    });
    expect(
      removeFrom([HEADER, ["GitHub", "x", "", null]], "GitHub").removed,
    ).not.toHaveProperty("extra");
  });

  it("refuses a target that is gone", () => {
    refused(
      TAB,
      { kind: "remove", name: "Website" },
      "DetailNotFound",
      "“Website” is no longer in your sheet.",
    );
  });
});

describe("restore", () => {
  it("gives back the table a remove changed, also with a repeated name, and is refused when run again", () => {
    const { table, removed } = removeFrom(TAB, "GitHub");
    const restored = run(table, { kind: "restore", ...removed });
    expect(restored.table).toEqual(TAB);
    expect(restored.edits).toEqual([
      { type: "insertRow", row: 3 },
      {
        type: "write",
        row: 3,
        column: 0,
        values: ["GitHub", "https://github.com/alex"],
      },
      { type: "writeCells", row: 3, column: 2, cells: [{ value: "work" }] },
    ]);
    expect(restored.result).toEqual({});
    refused(
      restored.table,
      { kind: "restore", ...removed },
      "DetailExists",
      "“GitHub” is already in the list.",
    );
  });

  it.each(["First", "Middle", "Last"])(
    "gives back the table after removing %s, with ignored rows directly above",
    (name) => {
      const table = [
        HEADER,
        ["", "above the first"],
        ["First", "1"],
        ["", "no name"],
        [],
        ["Middle", "2", "", 7, true],
        ["first", "repeated"],
        ["Last", "3"],
      ];
      const { table: without, removed } = removeFrom(table, name);
      expect(run(without, { kind: "restore", ...removed }).table).toEqual(
        table,
      );
    },
  );

  it("gives back the table when blank rows sit above the removed last detail", () => {
    const table = [HEADER, ["A", "1"], [], [], ["B", "2"]];
    const { table: without, removed } = removeFrom(table, "B");
    // Google does not return the trailing blank rows.
    const out = run(without.slice(0, 2), { kind: "restore", ...removed });
    expect(out.edits[0]).toEqual({ type: "insertRow", row: 4 });
    expect(out.table).toEqual(table);
  });

  it("lands directly below `after` when a row was added above meanwhile", () => {
    const { table, removed } = removeFrom(TAB, "GitHub");
    const grown = [HEADER, ["Blog", "b"], ["Email", "e"], ...table.slice(1)];
    const out = run(grown, { kind: "restore", ...removed });
    expect(out.edits[0]).toEqual({ type: "insertRow", row: 4 });
    expect(out.table[3]).toEqual(["Full name", "Alex Morgan"]);
    expect(out.table[4]).toEqual(["GitHub", "https://github.com/alex", "work"]);
  });

  it("lands at the end when `after` is gone", () => {
    const { table, removed } = removeFrom(TAB, "GitHub");
    const { table: shorter } = removeFrom(table, "Full name");
    const out = run([...shorter, [], [""]], { kind: "restore", ...removed });
    expect(out.edits[0]).toEqual({ type: "insertRow", row: 4 });
  });

  it("lands at index 1 with `after: null` and row 0", () => {
    const out = run(TAB, {
      kind: "restore",
      name: "Website",
      value: "w",
      row: 0,
      after: null,
    });
    expect(out.edits).toEqual([
      { type: "insertRow", row: 1 },
      { type: "write", row: 1, column: 0, values: ["Website", "w"] },
    ]);
  });

  it("refuses a name that is in the tab without being expected", () => {
    refused(
      TAB,
      { kind: "restore", name: "phone", value: "x", row: 0, after: null },
      "DetailExists",
      "“Phone” is already in the list.",
    );
  });

  it("puts back a long name and a long or multi-line value as they were", () => {
    const name = "n".repeat(60);
    for (const value of [
      "v".repeat(600),
      ` line 1\nline 2 ${"v".repeat(600)}`,
    ]) {
      const place = { row: 0, after: null };
      const out = run(TAB, { kind: "restore", name, value, ...place });
      expect(out.edits).toHaveLength(2);
      expect(out.table[1]).toEqual([name, value]);
    }
  });

  it("refuses an empty name", () => {
    refused(
      TAB,
      { kind: "restore", name: " ", value: "x", row: 0, after: null },
      "SchemaInvalid",
      DETAIL_TEXT.noName,
    );
  });
});

describe("restorePlace", () => {
  const table: Cell[][] = [HEADER, ["A"], ["", "ignored"], ["a"], ["B"], []];

  it("keeps the old row while only ignored rows are between it and `after`", () => {
    expect(restorePlace(table, 5, "A")).toBe(4);
    expect(restorePlace(table, 3, "A")).toBe(2);
  });

  it("goes below `after` when another detail is between, or the row is above it", () => {
    expect(restorePlace(table, 6, "A")).toBe(2);
    expect(restorePlace(table, 2, "B")).toBe(5);
    expect(restorePlace(table, 3, null)).toBe(1);
  });

  it("goes after the last row that holds anything when `after` is gone, never onto the header", () => {
    expect(restorePlace(table, 2, "gone")).toBe(5);
    expect(restorePlace([HEADER], 2, "gone")).toBe(1);
    expect(restorePlace([], 2, "gone")).toBe(1);
  });
});

describe.each(BLANK_TABS)("a %s tab", (_, tab) => {
  const seed = SEED_DETAIL_NAMES.map((name) => [name, ""]);
  const with_ = (i: number, row: string[]) => seed.with(i, row);
  const changes: [string, DetailChange, string[][]][] = [
    [
      "a rename",
      { kind: "rename", name: "Website", to: "Blog" },
      with_(5, ["Blog", ""]),
    ],
    [
      "a value",
      { kind: "setValue", name: "Email", value: "alex@example.com" },
      with_(1, ["Email", "alex@example.com"]),
    ],
    [
      "an add",
      { kind: "add", name: "Portfolio", value: "p" },
      [...seed, ["Portfolio", "p"]],
    ],
    ["a remove", { kind: "remove", name: "Full name" }, seed.slice(1)],
    [
      "a restore",
      { kind: "restore", name: "Blog", value: "b", row: 0, after: "Email" },
      seed.toSpliced(2, 0, ["Blog", "b"]),
    ],
    [
      "a value that is already so",
      { kind: "setValue", name: "Email", value: "" },
      seed,
    ],
  ];

  it.each(changes)(
    "is written whole, one write per row, with %s applied",
    (_kind, change, details) => {
      const before = structuredClone(tab);
      const out = changeDetails(tab, change);
      expect(tab).toEqual(before);
      expect(out.seeded).toBe(true);
      expect(out.edits).toEqual(
        [["Name", "Value"], ...details].map((values, row) => ({
          type: "write",
          row,
          column: 0,
          values,
        })),
      );
      expectRestUntouched(tab ?? [], out);
      expect(parseDetails(out.table).map((d) => [d.name, d.value])).toEqual(
        details,
      );
    },
  );

  it("refuses a target outside the predefined names", () => {
    refused(
      tab,
      { kind: "setValue", name: "Portfolio", value: "x" },
      "DetailNotFound",
      "“Portfolio” is no longer in your sheet.",
    );
  });
});

describe("the table of a missing tab", () => {
  it("is the header and the predefined names with the change", () => {
    const first = changeDetails(undefined, {
      kind: "setValue",
      name: "Email",
      value: "alex@example.com",
    });
    expect(first.table).toEqual([
      ["Name", "Value"],
      ["Full name", ""],
      ["Email", "alex@example.com"],
      ["Phone", ""],
      ["LinkedIn", ""],
      ["GitHub", ""],
      ["Website", ""],
    ]);
    expect(first.edits).toHaveLength(7);
  });
});

describe("limits", () => {
  const long = "a".repeat(41);
  it.each<[string, DetailChange, string]>([
    [
      "an added name of 41 characters",
      { kind: "add", name: long, value: "" },
      "A name can have up to 40 characters.",
    ],
    [
      "a new name of 41 characters",
      { kind: "rename", name: "Phone", to: long },
      DETAIL_TEXT.nameTooLong,
    ],
    [
      "an empty added name",
      { kind: "add", name: " ", value: "x" },
      DETAIL_TEXT.noName,
    ],
    [
      "an empty new name",
      { kind: "rename", name: "Phone", to: "" },
      DETAIL_TEXT.noName,
    ],
    [
      "a value of 501 characters",
      { kind: "setValue", name: "Phone", value: "v".repeat(501) },
      DETAIL_TEXT.valueTooLong,
    ],
    [
      "an added value of 501 characters",
      { kind: "add", name: "Blog", value: "v".repeat(501) },
      DETAIL_TEXT.valueTooLong,
    ],
    [
      "a value with a line break",
      { kind: "setValue", name: "Phone", value: "a\nb" },
      DETAIL_TEXT.valueLines,
    ],
  ])("refuse %s", (_, change, message) => {
    refused(TAB, change, "SchemaInvalid", message);
  });

  it("accept 40 characters for a name and 500 for a value, after trimming", () => {
    const [name, value] = ["a".repeat(40), "v".repeat(500)];
    expect(
      run(TAB, { kind: "add", name: ` ${name} `, value: ` ${value} ` })
        .table[6],
    ).toEqual([name, value]);
  });

  it("do not apply to the target: a 60-character name typed in the sheet stays addressable", () => {
    const name = "n".repeat(60);
    const table = [HEADER, [name, "v"]];
    expect(run(table, { kind: "setValue", name, value: "x" }).table[1]).toEqual(
      [name, "x"],
    );
    expect(run(table, { kind: "rename", name, to: "Short" }).table[1]).toEqual([
      "Short",
      "v",
    ]);
    expect(run(table, { kind: "remove", name }).table).toEqual([HEADER]);
  });
});

describe("applyDetailEdits", () => {
  it("applies edits in order on a copy, filling short rows and missing rows", () => {
    const table: Cell[][] = [HEADER, ["A"]];
    const before = structuredClone(table);
    const next = applyDetailEdits(table, [
      { type: "insertRow", row: 1 },
      { type: "write", row: 1, column: 2, values: ["c"] },
      { type: "deleteRow", row: 2 },
      { type: "write", row: 3, column: 0, values: ["D", "d"] },
    ]);
    expect(next).toEqual([HEADER, ["", "", "c"], [], ["D", "d"]]);
    expect(table).toEqual(before);
  });
});
