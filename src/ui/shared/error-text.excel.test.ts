import { PRODUCT_NAME } from "@/config";
import { describe, expect, it } from "vitest";
import { describeError, fileReason } from "./error-text";

describe("describeError for Excel file codes", () => {
  it("says the access refusal in the words of excel PRD §4.4", () => {
    expect(describeError({ code: "FileAccess", message: "x" })).toEqual({
      message: `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    });
  });

  it("says Can't use the file with the reason for a file problem", () => {
    expect(
      describeError({
        code: "FileMissing",
        message: "it was moved, renamed or deleted",
      }),
    ).toEqual({
      message: "Can't use the file: it was moved, renamed or deleted.",
    });
    expect(
      describeError({ code: "FileUnsupported", message: "a chart" }),
    ).toEqual({
      message: `Can't use the file: it contains a chart, which ${PRODUCT_NAME} can't keep safely.`,
    });
  });

  it("keeps the generic copy for codes it does not know", () => {
    expect(describeError({ code: "Unknown", message: "boom" })).toEqual({
      message: "Something went wrong. Try again.",
      detail: "boom",
    });
  });
});

describe("fileReason", () => {
  it("names the reason for each file code, and a fallback for the rest", () => {
    expect(fileReason("FileInUse")).toBe("another program is using it");
    expect(fileReason("FileEncrypted")).toBe(
      `it has a password, so ${PRODUCT_NAME} can't read it`,
    );
    expect(fileReason("FileUnsupported")).toBe(
      `it contains something ${PRODUCT_NAME} can't keep safely`,
    );
    expect(fileReason("Unknown")).toBe("it could not be read");
  });
});
