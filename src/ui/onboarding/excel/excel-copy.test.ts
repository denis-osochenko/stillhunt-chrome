import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { fileProblem } from "./excel-copy";

const err = (code: string, message = "") =>
  new TrackerError(code as never, message);

describe("fileProblem: the refusals of excel PRD §4.4", () => {
  it("a password-protected file says so and names the file in curly quotes", () => {
    expect(fileProblem(err("FileEncrypted"), "Book.xlsx")).toEqual({
      access: false,
      message: `“Book.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    });
  });

  it("a file that is not a readable .xlsx says to save it as .xlsx", () => {
    expect(fileProblem(err("FileNotExcel"), "Book.csv")).toEqual({
      access: false,
      message: `“Book.csv” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    });
  });

  it("a file that holds something that cannot be kept names it", () => {
    expect(fileProblem(err("FileUnsupported", "a chart"), "Book.xlsx")).toEqual(
      {
        access: false,
        message: `“Book.xlsx” contains a chart, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
      },
    );
  });

  it("an unsupported file without a named thing still reads as a sentence", () => {
    expect(fileProblem(err("FileUnsupported"), "B.xlsx").message).toContain(
      "contains something, which",
    );
  });
});

describe("fileProblem: the reasons of excel PRD §7.2", () => {
  it.each([
    ["FileMissing", "it was moved, renamed or deleted"],
    ["FileInUse", "another program is using it"],
    ["FileNotWritable", "it can't be changed"],
  ])("%s gives the reason after the name", (code, reason) => {
    expect(fileProblem(err(code), "Book.xlsx")).toEqual({
      access: false,
      message: `Can't use “Book.xlsx”: ${reason}.`,
    });
  });
});

describe("fileProblem: Chrome's access refusal", () => {
  it("is the access problem, so the step offers Try again", () => {
    expect(fileProblem(err("FileAccess"), "Book.xlsx")).toEqual({
      access: true,
      message: `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    });
  });
});

describe("fileProblem: any other failure", () => {
  it("falls back to the generic copy", () => {
    expect(fileProblem(new Error("boom"), "Book.xlsx")).toEqual({
      access: false,
      message: "Something went wrong. Try again.",
    });
  });
});
