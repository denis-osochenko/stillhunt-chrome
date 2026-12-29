import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { reasonOf, refusalOf } from "./file-problem";

describe("reasonOf", () => {
  it.each([
    [{ kind: "missing" }, "it was moved, renamed or deleted"],
    [{ kind: "busy" }, "another program is using it"],
    [{ kind: "unwritable" }, "it can't be changed"],
    [{ kind: "unreadable" }, "it isn't a readable Excel file"],
    [{ kind: "password" }, "it has a password"],
    [
      { kind: "unkept", what: "a digital signature" },
      `it contains a digital signature, which ${PRODUCT_NAME} can't keep safely`,
    ],
    [{ kind: "noHeader" }, "it has no Company and Title columns"],
  ] as const)("%j", (p, text) => {
    expect(reasonOf(p)).toBe(text);
  });
});

describe("refusalOf", () => {
  it.each([
    [
      { kind: "password" },
      `“J.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    ],
    [
      { kind: "unreadable" },
      `“J.xlsx” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    ],
    [
      { kind: "unkept", what: "a data table" },
      `“J.xlsx” contains a data table, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    ],
    [
      { kind: "missing" },
      "Can't use “J.xlsx”: it was moved, renamed or deleted.",
    ],
  ] as const)("%j", (p, text) => {
    expect(refusalOf("J.xlsx", p)).toBe(text);
  });
});
