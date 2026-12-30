import { describe, expect, it } from "vitest";
import { SchemaError } from "@/tracker/parse";
import {
  isShut,
  TRACKER_ERROR_CODES,
  TrackerError,
  toErrorInfo,
  wayOut,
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

describe("the way out of an error", () => {
  const ways = Object.fromEntries(
    TRACKER_ERROR_CODES.map((code) => [code, wayOut({ code })] as const).filter(
      ([, way]) => way !== null,
    ),
  );
  it("is known for every unavailable storage; everything else is a refusal", () => {
    expect(ways).toEqual({
      Offline: "wait",
      RateLimited: "wait",
      AuthExpired: "signIn",
      FileAccess: "allow",
      FileNotHere: "openHere",
      FileProblem: "setUpAgain",
    });
    expect([wayOut(null), wayOut(undefined)]).toEqual([null, null]);
  });
  it("a storage is shut when only the user can open it up", () => {
    expect(
      TRACKER_ERROR_CODES.filter((code) => isShut({ code })).sort(),
    ).toEqual(["FileAccess", "FileNotHere", "FileProblem"]);
    expect(isShut(undefined)).toBe(false);
  });
  it("a code of a newer version is a refusal", () => {
    expect(wayOut({ code: "Later" as never })).toBeNull();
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
    expect(wayOut({ code: "ReadOnly" })).toBeNull();
  });
  it("Locked is gone", () => {
    expect(toErrorInfo({ code: "Locked", message: "m" }).code).toBe("Unknown");
  });
  it("FormulaCell is a known code and not retryable", () => {
    expect(toErrorInfo({ code: "FormulaCell", message: "m" }).code).toBe(
      "FormulaCell",
    );
    expect(wayOut({ code: "FormulaCell" })).toBeNull();
  });
  it("TypedCell is a known code and not retryable", () => {
    expect(toErrorInfo({ code: "TypedCell", message: "m" }).code).toBe(
      "TypedCell",
    );
    expect(wayOut({ code: "TypedCell" })).toBeNull();
  });
});

describe("file errors", () => {
  const file = { reason: "unsupported", what: "a digital signature" } as const;
  it("a FileProblem keeps its reason through JSON", () => {
    const info = toErrorInfo(
      new TrackerError("FileProblem", "m", undefined, undefined, false, file),
    );
    expect(info).toEqual({ code: "FileProblem", message: "m", file });
    expect(toErrorInfo(JSON.parse(JSON.stringify(info)))).toEqual(info);
  });
  it("no other code carries one", () => {
    expect(toErrorInfo({ code: "Offline", message: "m", file })).toEqual({
      code: "Offline",
      message: "m",
    });
  });
  it.each(["FileAccess", "FileProblem", "FileNotHere"] as const)(
    "%s crosses JSON",
    (code) => {
      expect(toErrorInfo({ code, message: "m" }).code).toBe(code);
    },
  );
});
