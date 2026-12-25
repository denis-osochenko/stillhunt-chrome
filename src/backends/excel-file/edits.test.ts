import { describe, expect, it } from "vitest";
import { workbookParts, zipOf } from "@@/test/helpers/xlsx";
import { TrackerError } from "@/errors";
import { attr } from "./container/xml";
import { Workbook } from "./book/workbook";
import { step, writeEdits } from "./edits";

describe("step", () => {
  it("keeps a TrackerError as it is", async () => {
    const err = new TrackerError("FileMissing", "gone");
    await expect(step(() => Promise.reject(err))).rejects.toBe(err);
  });

  it("turns any other error into FileUnreadable with the original as cause", async () => {
    const original = new RangeError("broken part");
    const caught = await step(() => {
      throw original;
    }).catch((e: unknown) => e);
    expect(caught).toBeInstanceOf(TrackerError);
    expect((caught as TrackerError).code).toBe("FileUnreadable");
    expect((caught as Error).cause).toBe(original);
  });

  it("says file, not sheet, for a formula or typed refusal", async () => {
    const formula = await step(() => {
      throw new TrackerError(
        "FormulaCell",
        "This cell holds a formula in the sheet.",
      );
    }).catch((e: unknown) => e);
    expect((formula as TrackerError).message).toBe(
      "This cell holds a formula in the file.",
    );
    const typed = await step(() => {
      throw new TrackerError("TypedCell", "x");
    }).catch((e: unknown) => e);
    expect((typed as TrackerError).message).toBe(
      "This cell holds a number or a date in the file. Edit it there.",
    );
  });
});

describe("writeEdits: the Link column", () => {
  const DECL = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\r\n';
  const NS =
    'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

  /** Column A holds the Link, B another link with the same text; both are external. */
  async function book(): Promise<Workbook> {
    const xml =
      `${DECL}<worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>open</t></is></c>` +
      '<c r="B1" t="inlineStr"><is><t>open</t></is></c></row></sheetData>' +
      '<hyperlinks><hyperlink ref="A1" r:id="rId1"/><hyperlink ref="B1" r:id="rId2"/></hyperlinks></worksheet>';
    const rels =
      `${DECL}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      '<Relationship Id="rId1" Type="urn:link" Target="https://acme.com/x" TargetMode="External"/>' +
      '<Relationship Id="rId2" Type="urn:link" Target="https://acme.com/y" TargetMode="External"/></Relationships>';
    const parts = {
      ...workbookParts({ sheets: [{ title: "Tracker", rows: [] }] }),
      "xl/worksheets/sheet1.xml": xml,
      "xl/worksheets/_rels/sheet1.xml.rels": rels,
    };
    return Workbook.open(await zipOf(parts));
  }

  it("drops the external link of an edited Link cell whatever its target", async () => {
    const wb = await book();
    writeEdits(
      wb,
      [
        {
          rowIndex: 0,
          columnIndex: 0,
          value: "https://other.com/9",
          isDate: false,
        },
      ],
      0,
    );
    const links = wb.main().child("hyperlinks");
    expect(links?.children.length).toBe(1);
  });

  it("keeps the link with the same text in another column", async () => {
    const wb = await book();
    writeEdits(
      wb,
      [
        {
          rowIndex: 0,
          columnIndex: 0,
          value: "https://other.com/9",
          isDate: false,
        },
      ],
      0,
    );
    const links = wb.main().child("hyperlinks");
    const refs = (links?.children ?? []).map((n) =>
      typeof n === "string" ? "" : attr(n, "ref"),
    );
    expect(refs).toEqual(["B1"]);
  });
});
