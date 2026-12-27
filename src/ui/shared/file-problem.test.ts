import { describe, expect, it } from "vitest";
import type { TrackerErrorCode } from "@/errors";
import {
  emptySnapshot,
  type TrackerSnapshot,
} from "@/service/contract/snapshot";
import { fileProblem } from "./file-problem";

const withError = (
  code: TrackerErrorCode,
  message: string,
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot => ({
  ...emptySnapshot({ code, message }, { pendingWrites: 0, droppedWrites: 0 }),
  backend: "excel",
  source: { id: "f1", name: "Jobs.xlsx" },
  loadedAt: new Date(2026, 11, 27, 14, 2).getTime(),
  ...over,
});

describe("fileProblem", () => {
  it("asks for access when only that is missing", () => {
    expect(fileProblem(withError("FileAccess", "x"))).toEqual({
      kind: "access",
      text: "Allow access to “Jobs.xlsx” to see the latest copy and make changes.",
      reason: "",
    });
  });

  it("names the file, the reason and the time of the copy", () => {
    expect(
      fileProblem(withError("FileBusy", "another program is using it"))?.text,
    ).toBe(
      "Can't use “Jobs.xlsx”: another program is using it. Showing the copy from 14:02.",
    );
  });

  it("leaves out the copy when there is none", () => {
    expect(
      fileProblem(
        withError("FileMissing", "it was moved, renamed or deleted", {
          loadedAt: null,
        }),
      )?.text,
    ).toBe("Can't use “Jobs.xlsx”: it was moved, renamed or deleted.");
  });

  it("puts other errors in plain words", () => {
    expect(fileProblem(withError("SchemaInvalid", "raw"))?.reason).toBe(
      "it has no Company and Title columns",
    );
    expect(fileProblem(withError("Unknown", "raw"))?.reason).toBe(
      "it couldn't be read",
    );
  });

  it("is null for a working file, a file of another computer and Google Sheets", () => {
    const ok = withError("Unknown", "");
    delete ok.error;
    expect(fileProblem(ok)).toBeNull();
    expect(fileProblem(null)).toBeNull();
    expect(fileProblem(withError("FileElsewhere", "x"))).toBeNull();
    expect(
      fileProblem(withError("Offline", "x", { backend: "google-sheets" })),
    ).toBeNull();
  });
});
