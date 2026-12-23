import { describe, expect, it } from "vitest";
import { TrackerError } from "@/errors";
import { xlsxBytes } from "@@/test/helpers/xlsx";
import { openPackage } from "./package";
import { checkSupported, refuseCfb } from "./unsupported";

const WB = "xl/workbook.xml";
const MAIN = {
  name: "Tracker",
  part: "xl/worksheets/sheet1.xml",
  sheetId: 1,
  rId: "rId1",
};
const CFB = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
const utf16 = (s: string): number[] =>
  [...s].flatMap((c) => [c.charCodeAt(0), 0]);

function sampleWith(
  extraWorkbook = "",
  extra: Record<string, string | Uint8Array> = {},
): ReturnType<typeof openPackage> {
  return openPackage(
    xlsxBytes([{ name: "Tracker", rows: [["Company"]] }], extra, {
      workbookExtra: extraWorkbook,
    }),
  );
}

function refusal(fn: () => void): { code: string; message: string } {
  try {
    fn();
  } catch (e) {
    return {
      code: (e as TrackerError).code,
      message: (e as TrackerError).message,
    };
  }
  throw new Error("expected a refusal");
}

describe("unsupported: a CFB container (excel PRD §4.4)", () => {
  it("refuses a password-protected .xlsx as FileEncrypted", () => {
    const bytes = new Uint8Array([...CFB, 0, 0, ...utf16("EncryptionInfo")]);
    expect(refusal(() => refuseCfb(bytes)).code).toBe("FileEncrypted");
  });

  it("refuses an older binary file as FileNotExcel, and lets other bytes through", () => {
    expect(
      refusal(() => refuseCfb(new Uint8Array([...CFB, 1, 2, 3]))).code,
    ).toBe("FileNotExcel");
    expect(() => refuseCfb(new TextEncoder().encode("PK zip"))).not.toThrow();
  });
});

describe("unsupported: what the tracker cannot keep (excel PRD §4.4, M5)", () => {
  it.each([
    ["a chart", { "xl/charts/chart1.xml": "<c/>" }],
    ["a pivot table", { "xl/pivotTables/pivotTable1.xml": "<p/>" }],
    ["a macro", { "xl/vbaProject.bin": new Uint8Array([1]) }],
    [
      "a link to another file",
      { "xl/externalLinks/externalLink1.xml": "<e/>" },
    ],
  ])("refuses %s", (what, extra) => {
    const r = refusal(() => checkSupported(sampleWith("", extra), WB, MAIN));
    expect(r).toEqual({ code: "FileUnsupported", message: what });
  });

  it("refuses dates in the 1904 system", () => {
    const r = refusal(() =>
      checkSupported(sampleWith('<workbookPr date1904="1"/>'), WB, MAIN),
    );
    expect(r.message).toBe("dates in the 1904 system");
  });

  it("refuses a named range on the tracker tab, but not the built-in names or names on other tabs", () => {
    const named = sampleWith(
      '<definedNames><definedName name="Pick">Tracker!$A$1</definedName></definedNames>',
    );
    expect(refusal(() => checkSupported(named, WB, MAIN)).message).toBe(
      "a named range",
    );
    const builtin = sampleWith(
      '<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0">Tracker!$A$1:$H$9</definedName></definedNames>',
    );
    expect(() => checkSupported(builtin, WB, MAIN)).not.toThrow();
    const other = sampleWith(
      '<definedNames><definedName name="Pick">Journal!$A$1</definedName></definedNames>',
    );
    expect(() => checkSupported(other, WB, MAIN)).not.toThrow();
  });

  it("accepts a plain workbook", () => {
    expect(() => checkSupported(sampleWith(), WB, MAIN)).not.toThrow();
  });
});
