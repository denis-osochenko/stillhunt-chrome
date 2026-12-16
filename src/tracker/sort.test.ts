import { describe, expect, it } from "vitest";
import type { Cell } from "./parse";
import { sortOrder } from "./sort";
import type { CategoryDef, LabelDef, StandardColumn } from "./types";

// Deliberately NOT alphabetic: sort must follow this array's order.
const categories: readonly CategoryDef[] = [
  { name: "Offer", color: null, meaning: "" },
  { name: "Applied", color: null, meaning: "" },
  { name: "In progress", color: null, meaning: "" },
];

const labels: readonly LabelDef[] = [
  { label: "Applied", category: "Applied" },
  { label: "Tech interview", category: "In progress" },
  { label: "Offer", category: "Offer" },
  { label: "Loose", category: "" },
];

const HEADER: Cell[] = ["Company", "Status", "Updated on"];
const COLS: Partial<Record<StandardColumn, number>> = {
  Company: 0,
  Status: 1,
  "Updated on": 2,
};
// No Status column at all; "Updated on" sits in column 1.
const NO_STATUS: Partial<Record<StandardColumn, number>> = {
  Company: 0,
  "Updated on": 1,
};

const table = (...rows: Cell[][]): Cell[][] => [HEADER, ...rows];
const row = (status: Cell, updated: Cell = null): Cell[] => [
  "Co",
  status,
  updated,
];
const blank: Cell[] = [null, null, null];

describe("sortOrder", () => {
  it("orders by the categories array, not alphabetically", () => {
    const main = table(row("Tech interview"), row("Offer"), row("Applied"));
    expect(sortOrder(main, COLS, labels, categories)).toEqual([1, 2, 0]);
  });

  it("puts undated rows after dated ones of the same rank", () => {
    const main = table(row("Applied", null), row("Applied", "2025-01-01"));
    expect(sortOrder(main, COLS, labels, categories)).toEqual([1, 0]);
  });

  it("sorts an unknown last label with In progress", () => {
    const main = table(
      row("Mystery step"),
      row("Applied"),
      row("Tech interview"),
    );
    // Applied first; the unknown row ties with Tech interview (In progress) and keeps its place before it.
    expect(sortOrder(main, COLS, labels, categories)).toEqual([1, 0, 2]);
  });

  it("sorts a label with an empty category with In progress", () => {
    const main = table(row("Loose"), row("Applied"), row("Tech interview"));
    // Loose ties with Tech interview (In progress) and keeps its place before it.
    expect(sortOrder(main, COLS, labels, categories)).toEqual([1, 0, 2]);
  });

  it("falls back to after all categories when there is no In progress category", () => {
    const cats: readonly CategoryDef[] = [
      { name: "Offer", color: null, meaning: "" },
      { name: "Applied", color: null, meaning: "" },
    ];
    const main = table(
      row("Offer"),
      row("Mystery step"),
      row("Applied"),
      row(""),
    );
    // Unknown rows after every category, empty-status rows last.
    expect(sortOrder(main, COLS, labels, cats)).toEqual([0, 2, 1, 3]);
  });

  it("puts empty-status and blank middle rows last", () => {
    const main = table(row("Offer"), blank, row("Applied"));
    expect(sortOrder(main, COLS, labels, categories)).toEqual([0, 2, 1]);
  });

  it("excludes trailing blank rows from the order", () => {
    const main = table(row("Applied"), row("Offer"), blank, blank);
    const order = sortOrder(main, COLS, labels, categories);
    expect(order).toEqual([1, 0]);
  });

  it("uses the LAST label of a chain and honours ; and \\n separators", () => {
    const main = table(row("Applied, Tech interview"), row("Applied\nOffer"));
    // "Tech interview" -> In progress; "Offer" -> Offer category.
    expect(sortOrder(main, COLS, labels, categories)).toEqual([1, 0]);
  });

  it("reads dates as serial numbers and as strings alike", () => {
    const main = table(row("Applied", "2020-01-01"), row("Applied", 46000));
    // 46000 is a 2025 serial: newer than 2020, so it comes first.
    expect(sortOrder(main, COLS, labels, categories)).toEqual([1, 0]);
  });

  it("returns null when the rows are already in order", () => {
    const main = table(
      row("Offer"),
      row("Applied", "2025-01-01"),
      row("Applied", "2024-01-01"),
    );
    expect(sortOrder(main, COLS, labels, categories)).toBeNull();
  });

  it("returns null when there are no data rows", () => {
    expect(sortOrder([HEADER], COLS, labels, categories)).toBeNull();
    expect(sortOrder([], COLS, labels, categories)).toBeNull();
    expect(sortOrder([HEADER, blank], COLS, labels, categories)).toBeNull();
  });

  it("treats every row as empty-status when the Status column is missing", () => {
    const main = table(["A", "2025-01-01"], ["B", "2025-06-01"]);
    // All rows share the empty-status rank; dates still order them.
    expect(sortOrder(main, NO_STATUS, labels, categories)).toEqual([1, 0]);
  });

  it("keeps tied rows in their current relative order", () => {
    const main = table(
      row("Applied", "2025-03-03"),
      row("Applied", "2025-03-03"),
      row("Offer", "2020-01-01"),
    );
    expect(sortOrder(main, COLS, labels, categories)).toEqual([2, 0, 1]);
  });
});

describe("sortOrder: blank separator rows and undated rows", () => {
  // Rows carry a short id in the Company column so each case can state its
  // input and expected order as ids. Separator rows stay fully blank.
  const tagged = (id: string, status: Cell, updated: Cell = null): Cell[] => [
    id,
    status,
    updated,
  ];

  const check = (
    rows: Cell[][],
    ids: string[],
    expected: string[] | null,
  ): void => {
    const order = sortOrder(table(...rows), COLS, labels, categories);
    if (expected === null) {
      expect(order).toBeNull();
    } else {
      expect(order).not.toBeNull();
      expect(order?.map((i) => ids[i])).toEqual(expected);
    }
  };

  it.each([
    {
      name: "a blank row in the middle ends up after all real rows",
      rows: [tagged("offer", "Offer"), blank, tagged("applied", "Applied")],
      ids: ["offer", "blank", "applied"],
      expected: ["offer", "applied", "blank"],
    },
    {
      name: "a blank row first also ends up last",
      rows: [blank, tagged("offer", "Offer"), tagged("applied", "Applied")],
      ids: ["blank", "offer", "applied"],
      expected: ["offer", "applied", "blank"],
    },
    {
      name: "blanks do not disturb the order of tied real rows",
      rows: [
        tagged("applied-a", "Applied"),
        blank,
        tagged("applied-b", "Applied"),
      ],
      ids: ["applied-a", "blank", "applied-b"],
      expected: ["applied-a", "applied-b", "blank"],
    },
    {
      name: "several interleaved blanks all collect at the end",
      rows: [
        blank,
        tagged("offer", "Offer"),
        blank,
        tagged("applied", "Applied"),
        blank,
      ],
      ids: ["blank-1", "offer", "blank-2", "applied", "blank-3"],
      expected: ["offer", "applied", "blank-1", "blank-2"],
    },
    {
      name: "trailing blanks are excluded: one real row needs no move",
      rows: [tagged("applied", "Applied"), blank, blank],
      ids: ["applied", "blank-1", "blank-2"],
      expected: null,
    },
    {
      name: "trailing blanks are excluded when the real rows are already ordered",
      rows: [
        tagged("offer", "Offer"),
        tagged("applied", "Applied"),
        blank,
        blank,
      ],
      ids: ["offer", "applied", "blank-1", "blank-2"],
      expected: null,
    },
  ])("$name", ({ rows, ids, expected }) => check(rows, ids, expected));

  it.each([
    {
      name: "an undated row goes last within its category",
      rows: [
        tagged("applied-undated", "Applied", null),
        tagged("applied-dated", "Applied", "2025-01-01"),
      ],
      ids: ["applied-undated", "applied-dated"],
      expected: ["applied-dated", "applied-undated"],
    },
    {
      name: "several undated rows keep their input order after the dated ones",
      rows: [
        tagged("undated-1", "Applied", null),
        tagged("dated-new", "Applied", "2025-06-01"),
        tagged("undated-2", "Applied", null),
        tagged("dated-old", "Applied", "2024-01-01"),
      ],
      ids: ["undated-1", "dated-new", "undated-2", "dated-old"],
      expected: ["dated-new", "dated-old", "undated-1", "undated-2"],
    },
    {
      name: "the category outranks the date: undated Offer before dated Applied",
      rows: [
        tagged("applied-dated", "Applied", "2025-01-01"),
        tagged("offer-undated", "Offer", null),
      ],
      ids: ["applied-dated", "offer-undated"],
      expected: ["offer-undated", "applied-dated"],
    },
    {
      name: "an unparseable date counts as undated",
      rows: [
        tagged("applied-bad", "Applied", "not-a-date"),
        tagged("applied-dated", "Applied", "2025-01-01"),
      ],
      ids: ["applied-bad", "applied-dated"],
      expected: ["applied-dated", "applied-bad"],
    },
    {
      name: "an empty-string date counts as undated",
      rows: [
        tagged("applied-empty", "Applied", ""),
        tagged("applied-dated", "Applied", "2025-01-01"),
      ],
      ids: ["applied-empty", "applied-dated"],
      expected: ["applied-dated", "applied-empty"],
    },
  ])("$name", ({ rows, ids, expected }) => check(rows, ids, expected));

  it("ignores dates entirely when the sheet has no Updated on column", () => {
    // No "Updated on" in the columns map: undated rows are NOT pushed last,
    // every row ties and keeps its input order.
    const cols: Partial<Record<StandardColumn, number>> = { Company: 0 };
    const main = table(["undated", null], ["dated", "2025-01-01"]);
    expect(sortOrder(main, cols, labels, categories)).toBeNull();
  });
});
