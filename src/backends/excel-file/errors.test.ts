import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { FILE_ERROR_CODES, RETRYABLE, type FileErrorCode } from "@/errors";
import { FILE_REASONS, fileError, unsupported } from "./errors";

describe("FILE_REASONS", () => {
  it("gives the reason text of excel HLD §5.1 for each code but FileUnsupported", () => {
    expect(FILE_REASONS).toEqual({
      FileAccess: "access is needed",
      FileNotHere: "the file has not been opened in this browser",
      FileMissing: "it was moved, renamed or deleted",
      FileLocked: "another program is using it",
      FileReadOnly: "it can't be changed",
      FileUnreadable: "it isn't a readable Excel file",
      FileProtected: "it has a password",
    });
  });
});

describe("fileError", () => {
  it("carries the code and the reason as its message, never retryable", () => {
    const e = fileError("FileLocked");
    expect(e.code).toBe("FileLocked");
    expect(e.message).toBe("another program is using it");
    expect(RETRYABLE.has(e.code)).toBe(false);
  });
});

describe("unsupported", () => {
  it("names what the workbook contains in the product's words", () => {
    const e = unsupported("a pivot table");
    expect(e.code).toBe("FileUnsupported");
    expect(e.message).toBe(
      `it contains a pivot table, which ${PRODUCT_NAME} can't keep safely`,
    );
  });

  it("is the only file code without a fixed reason", () => {
    const withReason = Object.keys(FILE_REASONS) as FileErrorCode[];
    const rest = FILE_ERROR_CODES.filter((c) => !withReason.includes(c));
    expect(rest).toEqual(["FileUnsupported"]);
  });
});
