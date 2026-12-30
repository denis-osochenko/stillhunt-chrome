import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import type { FileReason } from "@/errors";
import { fileProblem, noAccess, notHere } from "./problem";

const NAME = "Job tracker 2026-12.xlsx";

describe("file errors", () => {
  it.each<[FileReason, string]>([
    ["missing", "it was moved, renamed or deleted"],
    ["locked", "another program is using it"],
    ["notWritable", "it can't be changed"],
    ["unreadable", "it isn't a readable Excel file"],
    ["password", "it has a password"],
    ["notTracker", "it has no Company and Title columns"],
  ])("%s", (reason, why) => {
    const e = fileProblem(NAME, reason);
    expect(e.code).toBe("FileProblem");
    expect(e.message).toBe(`Can't use “${NAME}”: ${why}.`);
    expect(e.file).toEqual({ reason });
  });

  it("unsupported names what the file contains", () => {
    const e = fileProblem(NAME, "unsupported", "a digital signature");
    expect(e.message).toBe(
      `Can't use “${NAME}”: it contains a digital signature, which ${PRODUCT_NAME} can't keep safely.`,
    );
    expect(e.file).toEqual({
      reason: "unsupported",
      what: "a digital signature",
    });
  });

  it("withdrawn access and a file that is not here", () => {
    expect([noAccess(NAME).code, noAccess(NAME).message]).toEqual([
      "FileAccess",
      `Allow access to “${NAME}” to see the latest copy and make changes.`,
    ]);
    expect([notHere(NAME).code, notHere(NAME).message]).toEqual([
      "FileNotHere",
      `Your tracker is the Excel file “${NAME}”. Open it on this computer.`,
    ]);
  });
});
