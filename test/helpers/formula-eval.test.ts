import { describe, expect, it } from "vitest";
import { evaluate, stringLiterals } from "./formula-eval";

describe("formula evaluator", () => {
  it("reads function names in any case", () => {
    expect(evaluate("and(1=1, 2>1)")).toBe(true);
    expect(evaluate('Lower("AB")')).toBe("ab");
  });

  it("collapses runs of spaces in TRIM and keeps other whitespace", () => {
    expect(evaluate('TRIM(" a   b\tc ")')).toBe("a b\tc");
  });

  it("gives an error from FIND with no hit, so ISNUMBER is false", () => {
    expect(evaluate('ISNUMBER(FIND("x","abc"))')).toBe(false);
    expect(evaluate('ISNUMBER(FIND("b","abc"))')).toBe(true);
    expect(evaluate('FIND("b","abc")')).toBe(2);
  });

  it("reads a doubled quote as one quote", () => {
    expect(evaluate('"a""b"')).toBe('a"b');
    expect(stringLiterals('"a""b"')).toEqual([{ raw: 'a""b', value: 'a"b' }]);
  });

  it("concatenates with & and compares text without case", () => {
    expect(evaluate('"a"&"b"&1')).toBe("ab1");
    expect(evaluate('"A"="a"')).toBe(true);
    expect(evaluate('""<>""')).toBe(false);
    expect(evaluate("1<>0")).toBe(true);
  });

  it("supports the text functions the rule builder uses", () => {
    expect(evaluate('SUBSTITUTE("a,b",",",";")')).toBe("a;b");
    expect(evaluate('RIGHT("abcdef",2)')).toBe("ef");
    expect(evaluate('REPT("ab",2)')).toBe("abab");
    expect(evaluate("CHAR(10)")).toBe("\n");
    expect(evaluate('N("stillhunt:v1")=0')).toBe(true);
    expect(evaluate("ROW()>1", { row: 2 })).toBe(true);
  });

  it("reads one cell reference, empty when the cell is missing", () => {
    expect(evaluate('$E1&"!"', { cells: { E1: "x" } })).toBe("x!");
    expect(evaluate('$E1=""')).toBe(true);
  });
});
