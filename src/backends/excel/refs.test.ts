import { describe, expect, it } from "vitest";
import {
  boundsText,
  mapRefs,
  parseBounds,
  parseSqref,
  shiftFormula,
  sqrefText,
  type FormulaRef,
} from "./refs";

function found(formula: string): string[] {
  const out: string[] = [];
  mapRefs(formula, (r: FormulaRef) => {
    const c = (x: FormulaRef["from"]): string =>
      `${x.colAbs ? "$" : ""}${x.col},${x.rowAbs ? "$" : ""}${x.row}`;
    out.push(
      `${r.kind}:${r.sheet ?? "-"}:${c(r.from)}${r.to ? ":" + c(r.to) : ""}`,
    );
    return r;
  });
  return out;
}

describe("mapRefs", () => {
  it("finds cells, ranges, columns and rows, with and without a tab", () => {
    expect(found("A1+$B$2")).toEqual(["cells:-:1,1", "cells:-:$2,$2"]);
    expect(found("SUM(Tracker!A2:C10,'My Tab''s'!$D:$E,3:$4)")).toEqual([
      "cells:Tracker:1,2:3,10",
      "columns:My Tab's:$4,$1:$5,$1048576",
      "rows:-:$1,3:$16384,$4",
    ]);
  });

  it("leaves names, functions, strings, errors and table references alone", () => {
    for (const f of [
      'LOG10(5)&"A1 ""B2"""',
      "XLS2026*Total.A1",
      "Jobs[[#This Row],[A1]]&Jobs[Company]",
      "#REF!+Tracker!#REF!",
      "1.5E3+2",
      "XFE1+A1048577",
      "MyName!Scope",
    ])
      expect(found(f), f).toEqual([]);
  });

  it("does not follow a reference into another workbook", () => {
    const f = "[1]Tracker!A5+'[2]Other tab'!B$6:C7+D8";
    expect(found(f)).toEqual(["cells:-:4,8"]);
    expect(mapRefs(f, () => null)).toBe(
      "[1]Tracker!A5+'[2]Other tab'!B$6:C7+#REF!",
    );
  });

  it("marks references over several tabs and ranges with a computed end", () => {
    const refs: FormulaRef[] = [];
    mapRefs("SUM(Jan:Mar!A2)+A2:INDEX(A:A,5)+Tracker!A2:Tracker!A5", (r) => {
      refs.push(r);
      return r;
    });
    expect(refs[0]).toMatchObject({ sheet: "Jan:Mar", spans: true });
    expect(refs.filter((r) => r.open).length).toBe(3);
  });

  it("writes the new area in the style it was written in", () => {
    const down = (f: string): string =>
      mapRefs(f, (r) => ({
        ...r,
        from: { ...r.from, row: r.from.row + 1 },
      }));
    expect(down("'My tab'!$A2 + B$3")).toBe("'My tab'!$A3 + B$4");
    expect(down("2:$5")).toBe("3:$5");
  });
});

describe("shiftFormula", () => {
  it("moves the relative parts only", () => {
    expect(shiftFormula('B2&$B2&B$2&$B$2&"B2"&Other!C3', 2, 1)).toBe(
      'C4&$B4&C$2&$B$2&"B2"&Other!D5',
    );
    expect(shiftFormula("A1", 0, 0)).toBe("A1");
    expect(shiftFormula("A2:B3", -1, 0)).toBe("A1:B2");
  });
});

describe("bounds", () => {
  it("reads and writes areas and lists", () => {
    expect(parseBounds("$C$5:B2")).toEqual({
      top: 2,
      bottom: 5,
      left: 2,
      right: 3,
    });
    expect(parseBounds("nope")).toBeNull();
    expect(parseBounds("A1 B2")).toBeNull();
    expect(boundsText({ top: 3, bottom: 3, left: 28, right: 28 })).toBe("AB3");
    expect(sqrefText(parseSqref("A2:A9  C3 x"))).toBe("A2:A9 C3");
  });
});
