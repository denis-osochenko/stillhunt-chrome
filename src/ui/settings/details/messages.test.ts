import { describe, expect, it } from "vitest";
import type { TrackerErrorCode } from "@/errors";
import { asFailure, doneText, explain } from "./messages";

const failed = (code: TrackerErrorCode, message = "") =>
  explain({ status: "failed", error: { code, message } });

describe("messages of the My details section", () => {
  it("shows a message about the detail itself word for word", () => {
    const gone = "“GitHub” is no longer in your sheet.";
    expect(failed("RowNotFound", gone)).toBe(gone);
  });

  it("gives the reason of a refusal and of a delay, like the other sections", () => {
    expect(failed("Forbidden")).toMatch(/^Could not save: Google refused/);
    expect(
      explain({
        status: "queued",
        id: "w1",
        error: { code: "Offline", message: "" },
      }),
    ).toMatch(/^Not saved yet .* will be saved when the tracker is reachable/);
  });

  it("names the detail by the name it has after the change", () => {
    const row = {
      name: "Phone",
      value: "",
      after: null,
      offset: 1,
      twins: 1,
      rowIndex: 1,
      cells: [],
    };
    expect(
      doneText({ type: "renameDetail", name: "a", to: "GitHub", value: "" }),
    ).toBe("GitHub saved.");
    expect(doneText({ type: "setDetail", name: "GitHub", value: "" })).toBe(
      "GitHub saved.",
    );
    expect(doneText({ type: "removeDetail", name: "GitHub", id: "1" })).toBe(
      "GitHub removed.",
    );
    expect(doneText({ type: "restoreDetail", row })).toBe("Phone restored.");
  });

  it("reads any thrown value as a failure", () => {
    expect(asFailure({ code: "ReadOnly", message: "View only." })).toEqual({
      status: "failed",
      error: { code: "ReadOnly", message: "View only." },
    });
    expect(asFailure(undefined)).toEqual({
      status: "failed",
      error: { code: "Unknown", message: "" },
    });
  });
});
