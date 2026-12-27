import { describe, expect, it } from "vitest";
import type { DetailChange } from "@/tracker/details";
import { givesName, heldBack } from "./detail-ops";

const detail = { name: "A", value: "1", after: null };
const CASES: Array<[DetailChange, boolean, ReturnType<typeof heldBack>]> = [
  [
    { kind: "add", name: "A", value: "1" },
    true,
    { text: { name: "A", value: "1" }, listedAs: null },
  ],
  [
    { kind: "rename", name: "A", to: "B" },
    true,
    { text: { name: "B" }, listedAs: "A" },
  ],
  [
    { kind: "setValue", name: "A", value: "" },
    false,
    { text: { value: "" }, listedAs: "A" },
  ],
  [{ kind: "remove", name: "A" }, false, { text: {} }],
  [{ kind: "restore", detail }, true, { text: {} }],
];

describe("detail-ops", () => {
  it.each(CASES)("%j: gives its row a name, %s", (change, named, held) => {
    expect(givesName(change)).toBe(named);
    expect(heldBack(change)).toStrictEqual(held);
  });
});
