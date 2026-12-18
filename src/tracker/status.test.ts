import { describe, expect, it } from "vitest";
import { SEED_LABELS as P } from "./labels";
import {
  chainSeparator,
  currentLabel,
  dropLastLabel,
  formatChain,
  parseStatus,
  sameChain,
  setStatusTransition,
  splitStatus,
} from "./status";

describe("inner spaces", () => {
  it("a Status cell treats labels differing only in inner spaces as one", () => {
    const r = parseStatus("Foo  bar, foo bar", []);
    expect(r.unknown).toEqual(["Foo  bar"]);
  });
});

describe("splitStatus", () => {
  it("splits on commas, semicolons and line breaks", () => {
    expect(splitStatus("Applied; HR screening\nTech interview, Offer")).toEqual(
      ["Applied", "HR screening", "Tech interview", "Offer"],
    );
  });
  it("handles CRLF", () => {
    expect(splitStatus("Applied\r\nRejected")).toEqual(["Applied", "Rejected"]);
  });
  it("drops empty items", () => {
    expect(splitStatus(" ;\n, ")).toEqual([]);
  });
  it("trims items around spaced semicolons", () => {
    expect(splitStatus("Applied ;  Tech interview")).toEqual([
      "Applied",
      "Tech interview",
    ]);
  });
  it("splits on a lone carriage return", () => {
    expect(splitStatus("Applied\rRejected")).toEqual(["Applied", "Rejected"]);
  });
});

describe("parseStatus", () => {
  it("canonicalises known labels and drops empties", () => {
    expect(parseStatus(" applied ,  tech INTERVIEW,,", P)).toEqual({
      chain: ["Applied", "Tech interview"],
      unknown: [],
    });
  });
  it("keeps typed spelling for unknown, dedupes unknown case-insensitively", () => {
    expect(parseStatus("Applied, coffee chat, Coffee Chat", P)).toEqual({
      chain: ["Applied", "coffee chat", "Coffee Chat"],
      unknown: ["coffee chat"],
    });
  });
  it("handles empty", () => {
    expect(parseStatus("", P)).toEqual({ chain: [], unknown: [] });
  });
});

describe("formatChain / currentLabel", () => {
  it('joins with ", " and returns last', () => {
    expect(formatChain(["A", "B"])).toBe("A, B");
    expect(currentLabel(["A", "B"])).toBe("B");
    expect(currentLabel([])).toBeUndefined();
  });
  it("joins with an explicit separator", () => {
    expect(formatChain(["A", "B"], "; ")).toBe("A; B");
  });
});

describe("chainSeparator", () => {
  it("reads the last separator in the cell", () => {
    expect(chainSeparator("Applied")).toBe(", ");
    expect(chainSeparator("")).toBe(", ");
    expect(chainSeparator("A; B")).toBe("; ");
    expect(chainSeparator("A\nB")).toBe("\n");
    expect(chainSeparator("A, B\nC")).toBe("\n");
    expect(chainSeparator("A\nB; C")).toBe("; ");
    expect(chainSeparator("A\r\nB")).toBe("\n");
  });
});

const today = "2026-03-04";
describe("setStatusTransition", () => {
  it("single replaces the chain and undo restores the cell", () => {
    const t = setStatusTransition({
      mode: "single",
      cell: "Applied, Tech interview",
      label: "Rejected",
      today,
      labels: P,
    });
    expect(t).toEqual({
      changed: true,
      newCell: "Rejected",
      updatedOn: today,
      undo: { kind: "restore", previousCell: "Applied, Tech interview" },
    });
  });
  it("history appends and undo removes last", () => {
    const t = setStatusTransition({
      mode: "history",
      cell: "Applied",
      label: "Tech interview",
      today,
      labels: P,
    });
    expect(t.newCell).toBe("Applied, Tech interview");
    expect(t.undo).toEqual({ kind: "removeLast", label: "Tech interview" });
    expect(t.changed).toBe(true);
  });
  it("history append keeps the cell's separator", () => {
    const append = (cell: string) =>
      setStatusTransition({
        mode: "history",
        cell,
        label: "Tech interview",
        today,
        labels: P,
      }).newCell;
    expect(append("Applied; HR screening")).toBe(
      "Applied; HR screening; Tech interview",
    );
    expect(append("Applied\nHR screening")).toBe(
      "Applied\nHR screening\nTech interview",
    );
    expect(append("Applied;")).toBe("Applied; Tech interview");
    expect(append("Applied\n")).toBe("Applied\nTech interview");
    expect(append("")).toBe("Tech interview");
  });
  it("same label is unchanged but still reports updatedOn; undo follows the mode", () => {
    const s = setStatusTransition({
      mode: "single",
      cell: "Applied",
      label: " applied",
      today,
      labels: P,
    });
    expect(s.changed).toBe(false);
    expect(s.newCell).toBe("Applied");
    expect(s.updatedOn).toBe(today);
    expect(s.undo).toEqual({ kind: "restore", previousCell: "Applied" });
    const h = setStatusTransition({
      mode: "history",
      cell: "Saved, applied ",
      label: "Applied",
      today,
      labels: P,
    });
    expect(h.changed).toBe(false);
    expect(h.newCell).toBe("Saved, applied ");
    expect(h.undo).toEqual({ kind: "removeLast", label: "Applied" });
  });
  it("carries only changed, newCell, updatedOn and undo", () => {
    const t = setStatusTransition({
      mode: "single",
      cell: "",
      label: "Applied",
      today,
      labels: P,
    });
    expect(Object.keys(t).sort()).toEqual([
      "changed",
      "newCell",
      "undo",
      "updatedOn",
    ]);
  });
});

describe("dropLastLabel", () => {
  it.each([", ", "; ", "\n", ",", ";\r\n", "\r\n"])(
    "drops the last label and its separator (%j)",
    (sep) => {
      expect(dropLastLabel(`Saved${sep}Applied`)).toBe("Saved");
      expect(dropLastLabel(`A${sep}B${sep}C${sep}`)).toBe(
        `A${sep}B`.replace(/[\s,;]+$/, ""),
      );
    },
  );
  it("returns empty for a single label or blank cell", () => {
    expect(dropLastLabel("Applied")).toBe("");
    expect(dropLastLabel("")).toBe("");
  });
});

describe("sameChain", () => {
  it("folds case and trims", () => {
    expect(
      sameChain(["Applied", " HR screening "], ["applied", "hr screening"]),
    ).toBe(true);
  });
  it("differs on length or element", () => {
    expect(sameChain(["Applied"], ["Applied", "Offer"])).toBe(false);
    expect(sameChain(["Applied"], ["Offer"])).toBe(false);
  });
});
