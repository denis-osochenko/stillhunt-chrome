import { describe, expect, it } from "vitest";
import { PREDEFINED_DETAILS, type DetailChange } from "@/tracker/details";
import { filledDetails, settledDetails, shownDetails } from "./shown-details";

const PREDEFINED = PREDEFINED_DETAILS.map((name) => ({ name, value: "" }));

const waits = (change: DetailChange | object, i = 0) => ({
  id: `q${i}`,
  change: change as DetailChange,
});

describe("shownDetails", () => {
  it("details that were not read yet show as the predefined names", () => {
    expect(shownDetails(null)).toEqual(PREDEFINED);
    expect(shownDetails({})).toEqual(PREDEFINED);
  });

  it("an empty list stays empty", () => {
    expect(shownDetails({ details: [] })).toEqual([]);
  });

  it("applies the waiting changes in order", () => {
    const details = [
      { name: "Email", value: "a" },
      { name: "GitHub", value: "" },
    ];
    expect(
      shownDetails({
        details,
        pendingDetails: [
          { kind: "set", name: "GitHub", field: "name", text: "GitLab" },
          { kind: "set", name: "gitlab", field: "value", text: "gl" },
          { kind: "add", name: "Blog", value: "b" },
          { kind: "remove", name: "Email" },
        ].map(waits),
      }),
    ).toEqual([
      { name: "GitLab", value: "gl" },
      { name: "Blog", value: "b" },
    ]);
    expect(details).toHaveLength(2);
  });

  it("applies waiting changes to the predefined names too", () => {
    expect(
      shownDetails({
        pendingDetails: [
          waits({ kind: "set", name: "Phone", field: "value", text: "007" }),
        ],
      }).find((d) => d.name === "Phone"),
    ).toEqual({ name: "Phone", value: "007" });
  });
});

describe("settledDetails", () => {
  it("has the values and removals that wait, and only names the sheet has", () => {
    expect(
      settledDetails({
        details: [
          { name: "Email", value: "a" },
          { name: "GitHub", value: "" },
          { name: "Phone", value: "1" },
        ],
        pendingDetails: [
          { kind: "set", name: "GitHub", field: "value", text: "gh" },
          { kind: "set", name: "GitHub", field: "name", text: "GitLab" },
          { kind: "add", name: "Blog", value: "b" },
          { kind: "remove", name: "Email" },
        ].map(waits),
      }),
    ).toEqual([
      { name: "GitHub", value: "gh" },
      { name: "Phone", value: "1" },
    ]);
  });
});

describe("filledDetails", () => {
  it("leaves out the details without a value, in the list's order", () => {
    expect(
      filledDetails({
        details: [
          { name: "B", value: "2" },
          { name: "Empty", value: "" },
          { name: "A", value: "1" },
        ],
      }).map((d) => d.name),
    ).toEqual(["B", "A"]);
    expect(filledDetails(null)).toEqual([]);
  });
});
