import { describe, expect, it } from "vitest";
import { shownDetails } from "./details";

const github = { name: "GitHub", value: "https://github.com/alex" };

describe("shownDetails", () => {
  it("shows the last read with the waiting changes applied in order", () => {
    const shown = shownDetails({
      details: [github],
      pendingDetails: [
        {
          id: "1",
          change: { type: "addDetail", name: "Phone", value: "007" },
          written: true,
        },
        {
          id: "2",
          change: {
            type: "editDetail",
            name: "phone",
            field: "name",
            text: "Mobile",
          },
        },
      ],
    });
    expect(shown).toEqual([github, { name: "Mobile", value: "007" }]);
  });

  it("knows nothing while the tab was never read, whatever waits", () => {
    const pendingDetails = [
      {
        id: "1",
        change: { type: "addDetail" as const, name: "Phone", value: "007" },
      },
    ];
    for (const s of [null, {}, { pendingDetails }])
      expect(shownDetails(s)).toBeNull();
  });

  it("keeps an empty list empty: the user removed every detail", () => {
    expect(shownDetails({ details: [] })).toEqual([]);
  });
});
