import { describe, expect, it } from "vitest";
import { createRowTexts } from "./row-texts.svelte";

describe("row-texts", () => {
  it("drops the text that was saved, but keeps what was typed since", () => {
    const t = createRowTexts();
    t.typed.set(1, { name: "A", value: "1" });
    t.clearTyped(1, "value", "1");
    expect(t.typed.get(1)).toEqual({ name: "A", value: undefined });
    t.typed.set(1, { name: "AB" });
    t.clearTyped(1, "name", "A");
    expect(t.typed.get(1)?.name).toBe("AB");
  });

  it("forgets one row and leaves the others", () => {
    const t = createRowTexts();
    for (const id of [1, 2]) {
      t.typed.set(id, { name: "x" });
      t.setError(id, "name", "bad");
      t.held.add(`${id}:name`).add(`${id}:value`);
    }
    t.forget(1);
    expect([...t.typed.keys()]).toEqual([2]);
    expect([...t.errors]).toEqual([[2, { field: "name", text: "bad" }]]);
    expect([...t.held]).toEqual(["2:name", "2:value"]);
  });

  it("clears everything", () => {
    const t = createRowTexts();
    t.typed.set(1, { name: "x" });
    t.setError(1, "value", "bad");
    t.held.add("1:name");
    t.sending.add("1:name");
    t.clear();
    expect([t.typed, t.errors, t.held, t.sending].map((m) => m.size)).toEqual([
      0, 0, 0, 0,
    ]);
  });
});
