import { describe, expect, it } from "vitest";
import { predefinedDetails } from "@/tracker/details";
import { settingsSnap } from "@@/test/helpers/settings";
import { shownDetails } from "./details";

const base = settingsSnap();
const withDetails = (over = {}) =>
  settingsSnap({
    schema: {
      ...(base.schema as NonNullable<typeof base.schema>),
      details: [{ name: "Phone", value: "1" }],
    },
    ...over,
  });

describe("shownDetails", () => {
  it("are the predefined names until the tracker has its tab", () => {
    expect(shownDetails(null)).toEqual(predefinedDetails());
    expect(shownDetails(base)).toEqual(predefinedDetails());
  });

  it("show changes that wait or are not reloaded yet, in order", () => {
    expect(
      shownDetails(
        withDetails({
          pendingDetails: [
            {
              id: "1",
              written: true,
              change: { kind: "add", name: "Fax", value: "" },
            },
            { id: "2", change: { kind: "setValue", name: "Fax", value: "2" } },
          ],
        }),
      ),
    ).toEqual([
      { name: "Phone", value: "1" },
      { name: "Fax", value: "2" },
    ]);
  });
});
