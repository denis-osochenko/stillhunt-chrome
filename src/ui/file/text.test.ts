import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { TrackerErrorCode } from "@/errors";
import {
  emptySnapshot,
  type TrackerSnapshot,
} from "@/service/contract/snapshot";
import {
  clock,
  elsewhereText,
  fileReason,
  fileState,
  isFile,
  refusalText,
  trackerNoun,
} from "./text";

const at = new Date(2026, 11, 24, 14, 5).getTime();
const file = (
  code?: TrackerErrorCode,
  message = "",
  loadedAt: number | null = at,
): TrackerSnapshot => ({
  ...emptySnapshot(
    { code: "Unknown", message: "" },
    { pendingWrites: 0, droppedWrites: 0 },
  ),
  backend: "excel",
  source: { id: "f1", name: "Jobs.xlsx" },
  loadedAt,
  error: code && { code, message },
});
const sheet = (code?: TrackerErrorCode): TrackerSnapshot => ({
  ...file(code),
  backend: "google-sheets",
});

describe("a tracker's kind", () => {
  it("is named by its storage", () => {
    expect([isFile(file()), isFile(sheet()), isFile(null)]).toEqual([
      true,
      false,
      false,
    ]);
    expect([trackerNoun(file()), trackerNoun(null)]).toEqual(["file", "sheet"]);
  });
});

describe("fileState", () => {
  it("is silent without a problem, for a sheet, and where set-up takes over", () => {
    expect(fileState(null)).toBeNull();
    expect(fileState(file())).toBeNull();
    expect(fileState(sheet("Offline"))).toBeNull();
    expect(fileState(file("FileNotHere"))).toBeNull();
  });

  it("asks for access", () => {
    expect(fileState(file("FileAccess"))).toEqual({
      kind: "access",
      text: "Allow access to “Jobs.xlsx” to see the latest copy and make changes.",
    });
  });

  it("names the problem and the time of the copy", () => {
    const e = ["FileProblem", "another program is using it"] as const;
    expect(fileState(file(...e))).toEqual({
      kind: "problem",
      text: "Can't use “Jobs.xlsx”: another program is using it. Showing the copy from 14:05.",
    });
    expect(fileState(file(...e, null))?.text).toBe(
      "Can't use “Jobs.xlsx”: another program is using it.",
    );
  });

  it("puts every reason in plain words", () => {
    const reason = (code: TrackerErrorCode, message: string) =>
      fileReason({ code, message });
    expect(reason("SchemaInvalid", "x")).toBe(
      "it has no Company and Title columns any more",
    );
    expect(reason("Unknown", "TypeError: x")).toBe(
      "something went wrong while reading it",
    );
    expect(reason("FileUnsupported", "it contains a table.")).toBe(
      "it contains a table",
    );
  });
});

describe("clock", () => {
  it("is hours and minutes, or nothing before a first load", () => {
    expect(clock(new Date(2026, 0, 2, 3, 4).getTime())).toBe("03:04");
    expect(clock(null)).toBe("");
  });
});

describe("elsewhereText", () => {
  it("is for an Excel tracker this computer has not opened", () => {
    expect(elsewhereText(file("FileNotHere"))).toBe(
      "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
    );
    expect(elsewhereText(file("FileAccess"))).toBeNull();
    expect(elsewhereText(sheet("FileNotHere"))).toBeNull();
    expect(elsewhereText(null)).toBeNull();
  });
});

describe("refusalText", () => {
  it.each([
    [
      "FilePassword",
      "",
      `“a.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    ],
    [
      "FileUnreadable",
      "",
      `“a.xlsx” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    ],
    [
      "FileUnsupported",
      `it contains a pivot table, which ${PRODUCT_NAME} can't keep safely`,
      `“a.xlsx” contains a pivot table, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    ],
    [
      "FileProblem",
      "another program is using it",
      "Can't use “a.xlsx”: another program is using it.",
    ],
  ])("%s", (code, message, text) => {
    expect(refusalText({ code, message }, "a.xlsx")).toBe(text);
  });

  it("leaves other failures to the error step", () => {
    expect(refusalText({ code: "PendingWrites" }, "a")).toBeNull();
    expect(refusalText(null, "a")).toBeNull();
  });
});
