import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { fileProblem, TrackerError, toErrorInfo } from "@/errors";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fileStateOf, isFile } from "./file-state";

const snap = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot => ({
  backend: "excel",
  source: { id: "f1", name: "Jobs.xlsx" },
  schema: null,
  rows: [],
  unknownLabels: [],
  readOnly: false,
  loadedAt: Date.UTC(2026, 11, 22, 14, 5),
  stale: false,
  pendingWrites: 0,
  ...over,
});

describe("fileStateOf", () => {
  it("is null without a tracker and for Google Sheets", () => {
    expect(fileStateOf(null)).toBeNull();
    expect(fileStateOf(snap({ backend: null }))).toBeNull();
    expect(fileStateOf(snap({ backend: "google-sheets" }))).toBeNull();
    expect(isFile(null)).toBe(false);
    expect(isFile(snap())).toBe(true);
  });

  it.each([
    [undefined, "ok", ""],
    [new TrackerError("FileAccess"), "access", ""],
    [new TrackerError("FileElsewhere"), "elsewhere", ""],
    [fileProblem("busy"), "problem", "another program is using it"],
    [
      fileProblem("unkept", "a data table"),
      "problem",
      `it contains a data table, which ${PRODUCT_NAME} can't keep safely`,
    ],
    [
      new TrackerError("SchemaInvalid", "raw"),
      "problem",
      "it has no Company and Title columns",
    ],
    [new Error("boom"), "problem", "something went wrong"],
  ])("%s", (e, kind, reason) => {
    const s = snap(e === undefined ? {} : { error: toErrorInfo(e) });
    expect(
      fileStateOf(JSON.parse(JSON.stringify(s)) as TrackerSnapshot),
    ).toEqual({ kind, reason, name: "Jobs.xlsx", at: "14:05" });
  });

  it("has no time before the first copy", () => {
    expect(fileStateOf(snap({ loadedAt: null }))?.at).toBe("");
  });
});
