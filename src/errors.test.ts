import { describe, expect, it } from "vitest";
import { SchemaError } from "@/tracker/parse";
import {
  FILE_ERROR_CODES,
  isFileError,
  RETRYABLE,
  TRACKER_ERROR_CODES,
  TrackerError,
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

describe("file error codes", () => {
  const FILE_CODES = [
    "FileAccess",
    "FileNotHere",
    "FileMissing",
    "FileLocked",
    "FileReadOnly",
    "FileUnreadable",
    "FileProtected",
    "FileUnsupported",
  ];

  it("lists the eight Excel file codes", () => {
    expect(FILE_ERROR_CODES).toEqual(FILE_CODES);
    expect(TRACKER_ERROR_CODES).toEqual(expect.arrayContaining(FILE_CODES));
    for (const c of FILE_CODES) expect(isFileError(c)).toBe(true);
    expect(isFileError("Forbidden")).toBe(false);
    expect(isFileError(undefined)).toBe(false);
  });

  it("none of them is retryable", () => {
    for (const c of FILE_CODES) expect(RETRYABLE.has(c as never)).toBe(false);
  });
});
