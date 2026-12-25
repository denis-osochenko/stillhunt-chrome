import { describe, expect, it } from "vitest";
import { SchemaError } from "@/tracker/parse";
import { RETRYABLE, TrackerError, isFileState, toErrorInfo } from "@/errors";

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

describe("isFileState", () => {
  it.each(["AccessNeeded", "FileProblem", "FileNotHere"] as const)(
    "%s makes the tracker read-only until a read succeeds",
    (code) => expect(isFileState({ code })).toBe(true),
  );
  it("no error and every other error does not", () => {
    expect(isFileState(undefined)).toBe(false);
    expect(isFileState({ code: "Offline" })).toBe(false);
    expect(isFileState({ code: "ReadOnly" })).toBe(false);
  });
});
