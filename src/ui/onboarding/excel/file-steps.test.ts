import { describe, expect, it } from "vitest";
import { MAX_NAME_LENGTH, PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import {
  ACCESS_REFUSED,
  createFileRequest,
  inspectRequest,
  openFileRequest,
  refusalText,
} from "./file-steps";

const file = { fileId: "f1", name: "Old.xlsx" };

describe("refusalText", () => {
  it("a password-protected file: the PRD §4.4 text with the file name", () => {
    expect(
      refusalText(new TrackerError("FileProtected", "it has a password"), file),
    ).toBe(
      `“Old.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    );
  });

  it("a file that is not a readable .xlsx: the PRD §4.4 text", () => {
    expect(refusalText(new TrackerError("FileUnreadable", "x"), file)).toBe(
      `“Old.xlsx” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    );
  });

  it("an unsupported feature: the error text without its leading 'it'", () => {
    const e = new TrackerError(
      "FileUnsupported",
      `it contains macros, which ${PRODUCT_NAME} can't keep safely`,
    );
    expect(refusalText(e, file)).toBe(
      `“Old.xlsx” contains macros, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    );
  });

  it("any other error is not a refusal", () => {
    expect(refusalText(new TrackerError("FileMissing", "x"), file)).toBeNull();
    expect(refusalText(new Error("boom"), file)).toBeNull();
    expect(refusalText(null, file)).toBeNull();
  });
});

describe("the access text", () => {
  it("names the product and asks for the change", () => {
    expect(ACCESS_REFUSED).toBe(
      `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    );
  });
});

describe("requests", () => {
  it("inspect sends the type and the file id", () => {
    expect(inspectRequest(file)).toEqual({ type: "excel-file", fileId: "f1" });
  });

  it("create carries the status mode and the file id, and no discard flag by default", () => {
    const r = createFileRequest("f1", "single", false);
    expect(r).toStrictEqual({
      type: "excel-file",
      statusMode: "single",
      fileId: "f1",
    });
  });

  it("create adds discardPending only when discarding", () => {
    expect(createFileRequest("f1", "history", true)).toStrictEqual({
      type: "excel-file",
      statusMode: "history",
      fileId: "f1",
      discardPending: true,
    });
  });

  it("open sends the picked name, capped at the RPC limit", () => {
    const long = { fileId: "f1", name: "x".repeat(MAX_NAME_LENGTH + 5) };
    expect(openFileRequest(long, false)).toStrictEqual({
      type: "excel-file",
      fileId: "f1",
      name: "x".repeat(MAX_NAME_LENGTH),
    });
  });

  it("open adds discardPending only when discarding", () => {
    expect(openFileRequest(file, false)).toStrictEqual({
      type: "excel-file",
      fileId: "f1",
      name: "Old.xlsx",
    });
    expect(openFileRequest(file, true)).toStrictEqual({
      type: "excel-file",
      fileId: "f1",
      name: "Old.xlsx",
      discardPending: true,
    });
  });
});
