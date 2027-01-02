import { describe, expect, it } from "vitest";
import { must } from "@@/test/helpers/must";
import { snap, row } from "@@/test/helpers/board";
import { buildBoard } from "./index";
import { reuseBoard } from "./reuse";
import type { Board, BoardView } from "./types";

const TODAY = "2026-12-18";
const VIEW: BoardView = {
  query: "",
  date: { kind: "any" },
  statuses: [],
  lastExpanded: false,
};
const rows = () => [
  row("Acme", ["Saved"], 2),
  row("Globex", ["Applied"], 3),
  row("Initech", ["Applied"], 4),
];
const build = (r = rows(), today = TODAY) => buildBoard(snap(r), VIEW, today);
const column = (b: Board, name: string) =>
  must(b.columns.find((c) => c.id === name));
const card = (b: Board, company: string) =>
  must(b.columns.flatMap((c) => c.cards).find((c) => c.company === company));

describe("reuseBoard", () => {
  it("is the earlier board when nothing differs", () => {
    const before = build();
    expect(reuseBoard(before, build())).toBe(before);
  });

  it("keeps every card and column that a move did not touch", () => {
    const before = build();
    const after = reuseBoard(
      before,
      build([
        row("Acme", ["Saved"], 2),
        row("Globex", ["Offer"], 3),
        row("Initech", ["Applied"], 4),
      ]),
    );
    expect(after).not.toBe(before);
    expect(column(after, "Saved")).toBe(column(before, "Saved"));
    expect(card(after, "Initech")).toBe(card(before, "Initech"));
    expect(card(after, "Globex")).not.toBe(card(before, "Globex"));
    expect(column(after, "Applied").cards.map((c) => c.company)).toEqual([
      "Initech",
    ]);
    expect(column(after, "Offer").cards.map((c) => c.company)).toEqual([
      "Globex",
    ]);
  });

  it("shows a changed order of unchanged cards", () => {
    const before = build();
    const [acme, globex, initech] = rows();
    const after = reuseBoard(
      before,
      build([must(acme), must(initech), must(globex)]),
    );
    expect(column(after, "Applied").cards).toEqual([
      card(before, "Initech"),
      card(before, "Globex"),
    ]);
  });

  it.each([
    ["the row number", { ref: { key: "acme\u0000", rowNumber: 9 } }],
    ["the link", { link: "https://acme.test" }],
    ["the notes", { notes: "x" }],
    ["the date", { updatedOn: "2026-12-01" }],
  ])("takes the new card when only %s changed", (_, over) => {
    const plain = row("Acme", ["Saved"], 2);
    const key = plain.ref.key;
    const ref = "ref" in over ? { ...over.ref, key } : plain.ref;
    const before = build([plain]);
    const next = build([{ ...plain, ...over, ref }]);
    const after = reuseBoard(before, next);
    expect(card(after, "Acme")).toBe(card(next, "Acme"));
  });

  it("gives every card its new age on the next day", () => {
    const after = reuseBoard(build(), build(rows(), "2026-12-19"));
    expect(card(after, "Acme").ageDays).toBe(2);
  });
});
