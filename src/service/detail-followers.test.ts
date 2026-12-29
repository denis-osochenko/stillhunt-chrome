import { describe, expect, it } from "vitest";
import type { DetailOp } from "@/backends/ops/detail-ops";
import { afterRefusal } from "./detail-followers";

const add = (name: string): DetailOp => ({
  type: "addDetail",
  name,
  value: "",
});
const value = (name: string): DetailOp => ({
  type: "editDetail",
  name,
  field: "value",
  text: "v",
});
const rename = (name: string, text: string): DetailOp => ({
  type: "editDetail",
  name,
  field: "name",
  text,
});
const remove = (name: string): DetailOp => ({
  type: "removeDetail",
  name,
  token: "t",
});

/** What becomes of each later change: "keep", "drop", or the name it goes to instead. */
const fates = (refused: DetailOp, later: DetailOp[]): string[] => {
  const fate = afterRefusal(refused, later);
  return later.map((op, i) => {
    const f = fate[i];
    if (f === "drop" || f === "keep" || f === undefined) return String(f);
    expect(f).toEqual({ ...op, name: f.name });
    return f.name;
  });
};

describe("afterRefusal (my-details HLD §5)", () => {
  it("sends what follows a refused name to the detail under its old name", () => {
    expect(
      fates(rename("GitHub", "Code"), [
        value("code"),
        value("Phone"),
        rename("Code", "Git"),
        value("Git"),
        add("Code"),
        value("Code"),
      ]),
    ).toEqual(["GitHub", "keep", "GitHub", "keep", "keep", "keep"]);
    expect(
      fates(rename("GitHub", "Code"), [remove("Code"), value("Code")]),
    ).toEqual(["GitHub", "keep"]);
  });

  it("drops it once another detail has taken the old name", () => {
    expect(
      fates(rename("GitHub", "Code"), [
        value("Code"),
        add("github"),
        value("GitHub"),
        value("Code"),
      ]),
    ).toEqual(["GitHub", "keep", "keep", "drop"]);
  });

  it("drops what follows a refused new detail, under each name it got", () => {
    expect(
      fates(add("Fax"), [
        value("fax"),
        rename("Fax", "Work"),
        value("Work"),
        value("Fax"),
        remove("Work"),
        add("Work"),
        value("Work"),
      ]),
    ).toEqual(["drop", "drop", "drop", "keep", "drop", "keep", "keep"]);
  });

  it("keeps everything behind a refused value or removal", () => {
    for (const op of [value("Fax"), remove("Fax")])
      expect(fates(op, [value("Fax"), add("Fax")])).toEqual(["keep", "keep"]);
  });

  it("keeps the name when only its case changes", () => {
    expect(fates(rename("GitHub", "github"), [value("github")])).toEqual([
      "GitHub",
    ]);
  });
});
