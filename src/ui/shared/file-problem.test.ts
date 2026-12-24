import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { settingsSnap } from "@@/test/helpers/settings";
import {
  accessNoticeText,
  excelFileState,
  fileProblemText,
  isExcel,
  withProblemReadOnly,
} from "./file-problem";

/** 14:02 UTC on the test date; the snapshot clock reads local time (TZ=UTC). */
const AT_1402 = Date.UTC(2026, 11, 22, 14, 2);

const excelSnap = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot =>
  settingsSnap({
    backend: "excel-file",
    source: { name: "Job tracker 2026-12.xlsx", id: "file-id" },
    ...over,
  });

describe("isExcel", () => {
  it("is true only for the excel-file backend", () => {
    expect(isExcel(excelSnap())).toBe(true);
    expect(isExcel(settingsSnap())).toBe(false);
    expect(isExcel(null)).toBe(false);
  });
});

describe("excelFileState", () => {
  it("is null without an error, for any backend", () => {
    expect(excelFileState(excelSnap())).toBeNull();
    expect(excelFileState(settingsSnap())).toBeNull();
    expect(excelFileState(null)).toBeNull();
  });

  it("maps NoFileAccess to the §7.1 state", () => {
    const s = excelSnap({
      error: {
        code: "NoFileAccess",
        message:
          'Can\'t use "Job tracker 2026-12.xlsx": access to it was withdrawn.',
      },
      stale: true,
    });
    expect(excelFileState(s)).toEqual({
      kind: "access",
      name: "Job tracker 2026-12.xlsx",
    });
  });

  it("maps a mapped reason to the §7.2 state with the copy time", () => {
    const s = excelSnap({
      error: {
        code: "NotFound",
        message: "whatever",
        reason: "it was moved, renamed or deleted",
      },
      stale: true,
      loadedAt: AT_1402,
    });
    expect(excelFileState(s)).toEqual({
      kind: "problem",
      name: "Job tracker 2026-12.xlsx",
      reason: "it was moved, renamed or deleted",
      at: "14:02",
    });
  });

  it("falls back to the code map when the snapshot has no reason", () => {
    const moved = excelSnap({ error: { code: "NotFound", message: "m" } });
    expect(excelFileState(moved)).toMatchObject({
      reason: "it was moved, renamed or deleted",
    });
    const locked = excelSnap({ error: { code: "ReadOnly", message: "m" } });
    expect(excelFileState(locked)).toMatchObject({
      reason: "it can't be changed",
    });
    const broken = excelSnap({
      error: { code: "SchemaInvalid", message: "m" },
    });
    expect(excelFileState(broken)).toMatchObject({
      reason: "it isn't a readable Excel file",
    });
  });

  it("uses the unknown reason for an error outside the §7.2 list", () => {
    const s = excelSnap({ error: { code: "Unknown", message: "m" } });
    expect(excelFileState(s)).toMatchObject({
      reason: "something is wrong with it",
    });
  });

  it("ignores AuthExpired: Google states never show with Excel (PRD §8.2)", () => {
    const s = excelSnap({
      error: { code: "AuthExpired", message: "Sign in again." },
    });
    expect(excelFileState(s)).toBeNull();
  });

  it("has no copy time without a last good copy", () => {
    const s = excelSnap({
      error: { code: "NotFound", message: "m", reason: "r" },
      loadedAt: null,
    });
    expect(excelFileState(s)).toMatchObject({ at: "" });
  });
});

describe("withProblemReadOnly", () => {
  it("forces read-only when the file has a problem, whatever the flag says", () => {
    // A snapshot stored while the file was fine must not keep pages editable
    // after the file broke (PRD §7.2).
    const s = excelSnap({
      error: {
        code: "ReadOnly",
        message: "m",
        reason: "another program is using it",
      },
      stale: true,
    });
    expect(s.readOnly).toBe(false);
    const view = withProblemReadOnly(s);
    expect(view).toMatchObject({ readOnly: true });
    expect(view).not.toBe(s);
    expect(s.readOnly).toBe(false); // the stored snapshot is untouched
  });

  it("forces read-only for withdrawn access too", () => {
    const s = excelSnap({ error: { code: "NoFileAccess", message: "m" } });
    expect(withProblemReadOnly(s)?.readOnly).toBe(true);
  });

  it("leaves a healthy snapshot, other backends and null alone", () => {
    const ok = excelSnap();
    expect(withProblemReadOnly(ok)).toBe(ok);
    const google = settingsSnap();
    expect(withProblemReadOnly(google)).toBe(google);
    expect(withProblemReadOnly(null)).toBeNull();
  });
});

describe("notice texts", () => {
  it("the §7.2 notice is verbatim, with the copy time", () => {
    expect(
      fileProblemText({
        kind: "problem",
        name: "Job tracker 2026-12.xlsx",
        reason: "it was moved, renamed or deleted",
        at: "14:02",
      }),
    ).toBe(
      "Can't use “Job tracker 2026-12.xlsx”: it was moved, renamed or deleted. Showing the copy from 14:02.",
    );
  });

  it("the §7.2 notice drops the copy time when there is no copy", () => {
    expect(
      fileProblemText({
        kind: "problem",
        name: "t.xlsx",
        reason: "another program is using it",
        at: "",
      }),
    ).toBe("Can't use “t.xlsx”: another program is using it.");
  });

  it("the §7.1 notice is verbatim, with Chrome's question", () => {
    expect(accessNoticeText("t.xlsx")).toBe(
      "Allow access to “t.xlsx” to see the latest copy and make changes. If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.",
    );
  });
});
