import { PRODUCT_NAME } from "@/config";
import { describe, expect, it } from "vitest";
import { fileProblem, noAccess, notHere } from "@/backends/excel/problem";
import { TrackerError, toErrorInfo } from "@/errors";
import { settingsSnap } from "@@/test/helpers/settings";
import { excel } from "./entry";
import { notHereText, refusalText } from "./problem-text";

const at = new Date(2026, 11, 22, 14, 2).getTime();
const snap = (e: TrackerError, loadedAt: number | null = at) =>
  settingsSnap({ backend: "excel", error: toErrorInfo(e), loadedAt });

describe("the notices of a file", () => {
  it("offers Allow while Chrome keeps the file closed, and says more while Chrome asks", () => {
    const s = snap(noAccess("Jobs.xlsx"));
    expect(excel.out.allow(s)).toEqual({
      text: "Allow access to “Jobs.xlsx” to see the latest copy and make changes.",
      button: "Allow",
    });
    expect(excel.out.allow(s, true).text).toBe(
      "Allow access to “Jobs.xlsx” to see the latest copy and make changes. If Chrome offers “Allow on every visit”, choose it and Chrome won't ask again.",
    );
  });

  it.each([
    ["missing", "it was moved, renamed or deleted"],
    ["locked", "another program is using it"],
    ["notWritable", "it can't be changed"],
    ["unreadable", "it isn't a readable Excel file"],
    ["password", "it has a password"],
    ["notTracker", "it has no Company and Title columns"],
  ] as const)("%s: the reason and the time of the copy", (reason, words) => {
    expect(
      excel.out.setUpAgain(snap(fileProblem("Jobs.xlsx", reason))),
    ).toEqual({
      text: `Can't use “Jobs.xlsx”: ${words}. Showing the copy from 14:02.`,
      button: "Set up again",
    });
  });

  it("names what the file contains, and no time without a copy", () => {
    const problem = fileProblem("Jobs.xlsx", "unsupported", "a macro");
    expect(excel.out.setUpAgain(snap(problem, null)).text).toBe(
      `Can't use “Jobs.xlsx”: it contains a macro, which ${PRODUCT_NAME} can't keep safely.`,
    );
  });
});

describe("refusalText", () => {
  it.each([
    [
      { reason: "password" as const },
      `“a.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    ],
    [
      { reason: "unreadable" as const },
      `“a.xlsx” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    ],
    [
      { reason: "unsupported" as const, what: "a pivot table" },
      `“a.xlsx” contains a pivot table, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    ],
  ])("%j", (file, text) => {
    expect(refusalText("a.xlsx", file, "notice")).toBe(text);
  });

  it("uses the notice sentence for the other reasons", () => {
    expect(refusalText("a.xlsx", { reason: "locked" }, "notice")).toBe(
      "notice",
    );
    expect(refusalText("a.xlsx", undefined, "notice")).toBe("notice");
  });
});

it("a file of another computer, and access refused in the popup", () => {
  expect(notHereText("Jobs.xlsx")).toBe(
    "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
  );
  expect(notHereText("Jobs.xlsx")).toBe(notHere("Jobs.xlsx").message);
  expect(excel.words.accessNeeded("Jobs.xlsx")).toBe(
    `${PRODUCT_NAME} needs access to “Jobs.xlsx” to add this job. Click Add to tracker again and allow it.`,
  );
});
