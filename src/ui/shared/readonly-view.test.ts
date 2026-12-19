import { describe, expect, it } from "vitest";
import { readonlyView } from "./readonly-view";

describe("readonlyView", () => {
  it("reads the live value of every property", () => {
    const state = { a: 1, b: "x" };
    const view = readonlyView(state);
    state.a = 2;
    expect(view.a).toBe(2);
    expect(Object.keys(view)).toEqual(["a", "b"]);
  });

  it("has no setters", () => {
    const view = readonlyView({ a: 1 });
    expect(() => {
      (view as { a: number }).a = 5;
    }).toThrow();
  });
});
