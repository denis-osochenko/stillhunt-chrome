import { describe, expect, it } from "vitest";
import { SchemaError } from "@/tracker/parse";
import { RETRYABLE, TrackerError, toErrorInfo } from "@/errors";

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
  it("carries the §7.2 reason when one is given (PRD §7.2)", () => {
    const e = new TrackerError(
      "NotFound",
      "m",
      undefined,
      undefined,
      undefined,
      "it was moved, renamed or deleted",
    );
    expect(e.reason).toBe("it was moved, renamed or deleted");
    expect("reason" in new TrackerError("Offline")).toBe(false);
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
  it("keeps the §7.2 reason across RPC and storage (PRD §7.2)", () => {
    const info = toErrorInfo({
      code: "ReadOnly",
      message: "m",
      reason: "another program is using it",
    });
    expect(info.reason).toBe("another program is using it");
    expect(JSON.parse(JSON.stringify(info))).toEqual(info);
    expect(toErrorInfo({ code: "ReadOnly", message: "m", reason: "" })).toEqual(
      { code: "ReadOnly", message: "m" },
    );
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
    "NoFileAccess",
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
