import { describe, expect, it } from "vitest";
import type { TrackerErrorCode } from "@/errors";
import { TrackerError } from "@/errors";
import { describeError } from "./error-text";

const GENERIC = "Something went wrong. Try again.";

describe("describeError", () => {
  it("passes a ReadOnly message through", () => {
    expect(
      describeError(
        new TrackerError("ReadOnly", "This spreadsheet is view-only."),
      ),
    ).toEqual({ message: "This spreadsheet is view-only." });
  });

  it("passes a FormulaCell message through", () => {
    expect(
      describeError({
        code: "FormulaCell",
        message: "This cell holds a formula in the sheet.",
      }),
    ).toEqual({ message: "This cell holds a formula in the sheet." });
  });

  it("passes a TypedCell message through", () => {
    expect(
      describeError({
        code: "TypedCell",
        message:
          "This cell holds a number or a date in the sheet. Edit it there.",
      }),
    ).toEqual({
      message:
        "This cell holds a number or a date in the sheet. Edit it there.",
    });
  });

  it("maps Offline", () => {
    expect(describeError(new TrackerError("Offline", "boom"))).toEqual({
      message:
        "Can't reach Google right now. Check your connection and try again.",
    });
  });

  it("maps RateLimited", () => {
    expect(describeError(new TrackerError("RateLimited", "boom"))).toEqual({
      message:
        "Google is limiting requests right now. Wait a minute and try again.",
    });
  });

  it("maps AuthExpired", () => {
    expect(describeError(new TrackerError("AuthExpired", "boom"))).toEqual({
      message: "Your Google sign-in has expired. Sign in again.",
    });
  });

  it("maps Forbidden", () => {
    expect(describeError(new TrackerError("Forbidden", "boom"))).toEqual({
      message:
        "Google refused access to this spreadsheet. Pick it again, or check that you can edit it.",
    });
  });

  it("maps NotFound", () => {
    expect(describeError(new TrackerError("NotFound", "boom"))).toEqual({
      message: "The spreadsheet no longer exists or was moved to the bin.",
    });
  });

  it("maps PopupBlocked", () => {
    expect(describeError(new TrackerError("PopupBlocked", "boom"))).toEqual({
      message:
        "Your browser blocked the picker window. Allow pop-ups for this page and try again.",
    });
  });

  it("maps PickerUnavailable", () => {
    expect(
      describeError(new TrackerError("PickerUnavailable", "boom")),
    ).toEqual({
      message:
        "The file picker didn't load. Check your connection and try again.",
    });
  });

  it("maps NotConfigured", () => {
    expect(describeError(new TrackerError("NotConfigured", "boom"))).toEqual({
      message: "No tracker is connected yet.",
    });
  });

  it.each([
    "PendingWrites",
    "SchemaInvalid",
    "Conflict",
    "Duplicate",
    "RowNotFound",
    "AmbiguousRow",
    "SignInCancelled",
  ] satisfies TrackerErrorCode[])(
    "passes the own message through for %s",
    (code) => {
      const own = `${code} failed`;
      expect(describeError(new TrackerError(code, own))).toEqual({
        message: own,
      });
    },
  );

  it.each(["BadRequest", "Unknown"] satisfies TrackerErrorCode[])(
    "falls back to the generic copy for %s with detail",
    (code) => {
      expect(describeError(new TrackerError(code, "raw reason"))).toEqual({
        message: GENERIC,
        detail: "raw reason",
      });
    },
  );

  it("falls back to the generic copy for plain errors", () => {
    expect(describeError(new Error("plain boom"))).toEqual({
      message: GENERIC,
      detail: "plain boom",
    });
  });

  it("falls back to the generic copy for objects without a code", () => {
    expect(describeError({ message: "obj boom" })).toEqual({
      message: GENERIC,
      detail: "obj boom",
    });
  });

  it("gives the generic message for a string or null input", () => {
    expect(describeError("just a string")).toEqual({
      message: GENERIC,
      detail: "just a string",
    });
    expect(describeError(null)).toEqual({ message: GENERIC });
    expect(describeError(undefined)).toEqual({ message: GENERIC });
    expect(describeError({})).toEqual({ message: GENERIC });
  });

  it("falls back to the generic copy for an unrecognized code", () => {
    expect(describeError({ code: "MadeUp", message: "weird" })).toEqual({
      message: GENERIC,
      detail: "weird",
    });
  });

  it("never throws on hostile input", () => {
    expect(() => describeError(Object.create(null))).not.toThrow();
  });
});

describe("describeError for file errors", () => {
  it("gives the reason as a sentence", () => {
    expect(
      describeError({
        code: "FileMissing",
        message: "it was moved, renamed or deleted",
      }),
    ).toEqual({ message: "It was moved, renamed or deleted." });
    expect(
      describeError({
        code: "FileUnreadable",
        message: "it isn't a readable Excel file",
      }),
    ).toEqual({ message: "It isn't a readable Excel file." });
  });

  it("gives the access sentence for FileAccess", () => {
    expect(
      describeError({ code: "FileAccess", message: "access is needed" }),
    ).toEqual({
      message: "Chrome needs your permission to open the file.",
    });
  });

  it("gives the not-opened sentence for FileNotHere", () => {
    expect(
      describeError({
        code: "FileNotHere",
        message: "the file has not been opened in this browser",
      }),
    ).toEqual({
      message: "This file has not been opened in this browser yet.",
    });
  });

  it("keeps the generic copy for a file error without a message", () => {
    expect(describeError({ code: "FileLocked" })).toEqual({ message: GENERIC });
  });
});
