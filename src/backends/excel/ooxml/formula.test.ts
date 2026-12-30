import { describe, expect, it } from "vitest";
import { mapRefs, references, rowsOf, shiftRefs } from "./formula";
import { MAX_ROW } from "./refs";

/** Each reference as `tab|text`, `?` when one side of `:` is something else. */
const found = (f: string): string[] =>
  references(f).map(
    (r) => `${r.sheet ?? ""}|${f.slice(r.start, r.end)}${r.open ? "?" : ""}`,
  );
/** Every row ten further down, `$` or not. */
const plus10 = (f: string): string =>
  mapRefs(f, (_, r) => ({ top: r.top + 10, bottom: r.bottom + 10 }));

describe("references", () => {
  it.each<[string, string[]]>([
    ["A1+$B$2*C$3-$D4", ["|A1", "|$B$2", "|C$3", "|$D4"]],
    ["SUM(A1:B2,C:C,$2:$5)", ["|A1:B2", "|C:C", "|$2:$5"]],
    [
      "Tracker!B5&Other.Tab!C6",
      ["Tracker|Tracker!B5", "Other.Tab|Other.Tab!C6"],
    ],
    ["'Bob''s Jobs!'!A1:A9", ["Bob's Jobs!|'Bob''s Jobs!'!A1:A9"]],
    ["Übersicht!B2", ["Übersicht|Übersicht!B2"]],
    [`"A1 ""B2"" "&C3`, ["|C3"]],
    [`INDIRECT("B5")`, []],
    ["LOG10(A1)+ATAN2(1,2)", ["|A1"]],
    ["Table1[Company]+Table1[[#This Row],[B2]]", []],
    ["[@Title]&A1", ["|A1"]],
    ["[1]Tracker!B5+B6", ["|B6"]],
    ["'[Old.xlsx]Tracker'!B5+B6", ["|B6"]],
    ["rate_2026*A1+my.B5", ["|A1"]],
    ["#REF!+A1+Tracker!#REF!", ["|A1"]],
    ["1E5+2.5E+3*A1", ["|A1"]],
    ["A2:INDEX(B:B,5)", ["|A2?", "|B:B"]],
    ["INDEX(B:B,2):A9", ["|B:B", "|A9?"]],
    ["A1:B2:C3", ["|A1:B2?", "|C3?"]],
    ["A1 : A9", ["|A1 : A9"]],
    ["XFE1+A1048577+ABCD1", []],
    ["{1,2;3,4}+A1", ["|A1"]],
    ["Tracker!Total+B2", ["|B2"]],
    ["TRUE+A1^-B2%", ["|A1", "|B2"]],
  ])("%s", (f, expected) => {
    expect(found(f)).toEqual(expected);
  });

  it("a reference over several tabs names both", () => {
    expect(references("SUM(First:Last!A5)")[0]?.sheets).toEqual([
      "First",
      "Last",
    ]);
    expect(references("'My First:My Last'!A5")[0]?.sheets).toEqual([
      "My First",
      "My Last",
    ]);
  });

  it("a reference to a tab spaces its ends like any other", () => {
    expect(references("A9:A2").map(rowsOf)).toEqual([{ top: 2, bottom: 9 }]);
    expect(references("B:B").map(rowsOf)).toEqual([
      { top: 1, bottom: MAX_ROW },
    ]);
  });
});

describe("mapRefs", () => {
  it("changes only the rows, with everything around them as it was", () => {
    expect(
      plus10(`IF( $B$2 = "B2" , 'It''s'!C3:$D$4, SUM(E:E, $5:6) )+[1]X!A1`),
    ).toBe(`IF( $B$12 = "B2" , 'It''s'!C13:$D$14, SUM(E:E, $15:16) )+[1]X!A1`);
  });

  it("keeps the direction of a range written from below", () => {
    expect(mapRefs("A9:A2", () => ({ top: 2, bottom: 10 }))).toBe("A10:A2");
  });

  it("null leaves a reference alone", () => {
    expect(mapRefs("A1+A 2", () => null)).toBe("A1+A 2");
  });
});

describe("shiftRefs", () => {
  it("moves the parts without $, in every tab", () => {
    expect(shiftRefs("$A1+A$1+A1+Two!B2:$C$3+D:$E", 2, 1)).toBe(
      "$A3+B$1+B3+Two!C4:$C$3+E:$E",
    );
    expect(shiftRefs("SUM(1:$2)", 3, 0)).toBe("SUM(4:$2)");
    expect(shiftRefs("A1", 0, 0)).toBe("A1");
  });

  it("moves references to other files as well", () => {
    expect(
      shiftRefs(
        "[1]Rates!B2*C2+'[Old.xlsx]My Tab'!$B$2:B2+[1]One:Two!C$3+[1]Rates!Total",
        2,
        1,
      ),
    ).toBe(
      "[1]Rates!C4*D4+'[Old.xlsx]My Tab'!$B$2:C4+[1]One:Two!D$3+[1]Rates!Total",
    );
  });

  it("wraps at the edge, as the format does", () => {
    expect(shiftRefs("$B1048576", 1, 0)).toBe("$B1");
    expect(shiftRefs("$B1", -1, 0)).toBe("$B1048576");
  });
});
