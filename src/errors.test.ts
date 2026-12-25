import { PRODUCT_NAME } from "@/config";
import { describe, expect, it } from "vitest";
import { SchemaError } from "@/tracker/parse";
import {
  RETRYABLE,
  TrackerError,
  fileProblem,
  fileReasonText,
  isFileError,
  toErrorInfo,
} from "@/errors";

describe("TrackerError", () => {
  it("carries code, message and current", () => {
    const e = new TrackerError("Conflict", "changed", { Status: "Saved" });
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe("TrackerError");
    expect(e.code).toBe("Conflict");
    expect(e.message).toBe("changed");
    expect(e.current).toEqual({ Status: "Saved" });
  });
  it("defaults the message to the code", () => {
    expect(new TrackerError("Offline").message).toBe("Offline");
    expect("current" in new TrackerError("Offline")).toBe(false);
  });
});

describe("toErrorInfo", () => {
  it("serializes a TrackerError", () => {
    const info = toErrorInfo(new TrackerError("Conflict", "m", { Notes: "x" }));
    expect(info).toEqual({
      code: "Conflict",
      message: "m",
      current: { Notes: "x" },
    });
    expect(JSON.parse(JSON.stringify(info))).toEqual(info);
  });
  it("keeps the code of a SchemaError and of a serialized info object", () => {
    expect(toErrorInfo(new SchemaError("bad"))).toEqual({
      code: "SchemaInvalid",
      message: "bad",
    });
    expect(toErrorInfo({ code: "RowNotFound", message: "gone" })).toEqual({
      code: "RowNotFound",
      message: "gone",
    });
  });
  it("maps anything else to Unknown", () => {
    expect(toErrorInfo(new Error("boom"))).toEqual({
      code: "Unknown",
      message: "boom",
    });
    expect(
      toErrorInfo({ code: "EACCES", message: "x", current: { Notes: "y" } }),
    ).toEqual({
      code: "Unknown",
      message: "x",
    });
    expect(toErrorInfo("str")).toEqual({ code: "Unknown", message: "str" });
    expect(toErrorInfo(null)).toEqual({ code: "Unknown", message: "null" });
  });
});

describe("RETRYABLE", () => {
  it("RETRYABLE is Offline, RateLimited and AuthExpired", () => {
    expect([...RETRYABLE].sort()).toEqual([
      "AuthExpired",
      "Offline",
      "RateLimited",
    ]);
  });
});

describe("new error codes", () => {
  it.each([
    "Forbidden",
    "RateLimited",
    "PopupBlocked",
    "PickerUnavailable",
    "BadRequest",
  ])("toErrorInfo keeps each new code: %s", (code) => {
    expect(toErrorInfo({ code, message: "m" })).toEqual({ code, message: "m" });
  });
  it("ReadOnly is a known code and not retryable", () => {
    expect(toErrorInfo({ code: "ReadOnly", message: "m" }).code).toBe(
      "ReadOnly",
    );
    expect(RETRYABLE.has("ReadOnly")).toBe(false);
  });
  it("Locked is gone", () => {
    expect(toErrorInfo({ code: "Locked", message: "m" }).code).toBe("Unknown");
  });
  it("FormulaCell is a known code and not retryable", () => {
    expect(toErrorInfo({ code: "FormulaCell", message: "m" }).code).toBe(
      "FormulaCell",
    );
    expect(RETRYABLE.has("FormulaCell")).toBe(false);
  });
  it("TypedCell is a known code and not retryable", () => {
    expect(toErrorInfo({ code: "TypedCell", message: "m" }).code).toBe(
      "TypedCell",
    );
    expect(RETRYABLE.has("TypedCell")).toBe(false);
  });
});

describe("file errors", () => {
  it.each([
    ["missing", "it was moved, renamed or deleted"],
    ["busy", "another program is using it"],
    ["not-writable", "it can't be changed"],
    ["not-readable", "it isn't a readable Excel file"],
    ["password", "it isn't a readable Excel file"],
    ["not-a-tracker", "it has no Company and Title columns"],
  ] as const)("says why for %s", (reason, words) => {
    expect(fileReasonText({ reason })).toBe(words);
  });
  it("names what can't be kept", () => {
    expect(fileReasonText({ reason: "unsupported", what: "macros" })).toBe(
      `it contains macros, which ${PRODUCT_NAME} can't keep safely`,
    );
  });
  it("builds the sentence with the name and no full stop", () => {
    const e = fileProblem({ reason: "busy" }, "Job tracker.xlsx");
    expect(e.code).toBe("FileProblem");
    expect(e.message).toBe(
      "Can't use “Job tracker.xlsx”: another program is using it",
    );
    expect(fileProblem({ reason: "busy" }).message).toBe(
      "another program is using it",
    );
  });
  it("carries the fault across toErrorInfo, and drops an unknown one", () => {
    const info = toErrorInfo(
      fileProblem({ reason: "unsupported", what: "macros" }, "a.xlsx"),
    );
    expect(info.file).toEqual({ reason: "unsupported", what: "macros" });
    expect(toErrorInfo(JSON.parse(JSON.stringify(info)))).toEqual(info);
    expect(
      toErrorInfo({ code: "FileProblem", message: "m", file: { reason: "?" } }),
    ).toEqual({ code: "FileProblem", message: "m" });
  });
  it("knows the three file codes, none of them retried", () => {
    for (const code of ["FileAccess", "FileNotHere", "FileProblem"] as const) {
      expect(isFileError(code)).toBe(true);
      expect(RETRYABLE.has(code)).toBe(false);
    }
    expect(isFileError("Offline")).toBe(false);
    expect(isFileError(undefined)).toBe(false);
  });
});
