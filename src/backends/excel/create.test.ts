/** What a new tracker file holds (Excel PRD §9, M2). */
import { describe, expect, it } from "vitest";
import { partText } from "@@/test/helpers/xlsx-parts";
import type { StatusMode } from "@/tracker/types";
import { newTrackerFile } from "./create";
import { Workbook } from "./workbook";

async function created(mode: StatusMode) {
  const bytes = await newTrackerFile(mode);
  const book = await Workbook.open(bytes);
  const part = async (path: string) => (await partText(bytes, path)) ?? "";
  const tab = (title: string) =>
    part(
      title === "Tracker" ? book.main.path : (book.side(title)?.path ?? title),
    );
  return { tab, part };
}

const dropdowns = (xml: string) =>
  [
    ...xml.matchAll(
      /<dataValidation [^>]*sqref="([^"]+)"[^>]*><formula1>([^<]+)</g,
    ),
  ].map(([, sqref, list]) => [sqref, list]);

const TABS = ["Tracker", "Statuses", "Categories", "Settings"];

describe("a new tracker file", () => {
  it("has a frozen, styled header on every tab", async () => {
    const { tab, part } = await created("history");
    for (const title of TABS) {
      const xml = await tab(title);
      expect(xml, title).toMatch(/<pane ySplit="1"[^>]*state="frozen"/);
      expect(xml, title).toMatch(/<c r="A1" t="inlineStr" s="1">/);
      expect(xml, title).toContain("<cols>");
    }
    const styles = await part("xl/styles.xml");
    // Style 1: the second font, fill and border.
    expect(styles).toMatch(
      /<cellXfs count="\d+"><xf [^>]*\/><xf numFmtId="0" fontId="1" fillId="2" borderId="1"/,
    );
    expect(styles).toMatch(/<\/font><font><b\/>/);
    expect(styles).toContain('<fgColor rgb="FFF1F3F4"/>');
    expect(styles).toContain('<bottom style="thin"/>');
  });

  it("filters the tracker's columns, under the name Excel looks for", async () => {
    const { tab, part } = await created("history");
    expect(await tab("Tracker")).toContain('<autoFilter ref="A1:H1000"/>');
    expect(await part("xl/workbook.xml")).toContain(
      '<definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">Tracker!$A$1:$H$1000</definedName>',
    );
  });

  it("offers the categories on the Statuses tab", async () => {
    const { tab } = await created("history");
    expect(dropdowns(await tab("Statuses"))).toEqual([
      ["B2:B1048576", "Categories!$A$2:$A$1000"],
    ]);
  });

  it("offers the statuses on the tracker with one status per job only", async () => {
    const single = await created("single");
    expect(dropdowns(await single.tab("Tracker"))).toEqual([
      ["D2:D1048576", "Statuses!$A$2:$A$1000"],
    ]);
    const history = await created("history");
    expect(dropdowns(await history.tab("Tracker"))).toEqual([]);
  });

  it("colours the tracker's rows by status", async () => {
    const { tab } = await created("history");
    expect(await tab("Tracker")).toMatch(
      /<conditionalFormatting sqref="A1:H1048576"><cfRule type="expression" dxfId="\d+" priority="1">/,
    );
  });
});
