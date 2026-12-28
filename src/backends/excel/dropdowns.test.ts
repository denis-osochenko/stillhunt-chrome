import { describe, expect, it } from "vitest";
import { trackerBook } from "@@/test/fakes/excel/tracker-book";
import { checkXlsx } from "@@/test/helpers/check-xlsx";
import { Book } from "./book";
import { dropdownInPlace, replaceDropdown, type Dropdown } from "./dropdowns";

const D: Dropdown = { col: 4, source: "Statuses", lastRow: 17 };
const list = (sqref: string, source: string, extra = ""): string =>
  `<dataValidation type="list" sqref="${sqref}"${extra}><formula1>${source}</formula1></dataValidation>`;
const block = (...v: string[]): string =>
  `<dataValidations count="${v.length}">${v.join("")}</dataValidations>`;
const ext = (sqref: string, source: string): string =>
  `<x14:dataValidation type="list"><x14:formula1><xm:f>${source}</xm:f></x14:formula1><xm:sqref>${sqref}</xm:sqref></x14:dataValidation>`;
const extBlock = (...v: string[]): string =>
  `<extLst><ext uri="u"><x14:dataValidations count="${v.length}">${v.join("")}</x14:dataValidations></ext></extLst>`;

/** Whether it was in place, and the validations after it was put there. */
async function placed(after: string, d = D) {
  const book = await Book.open(trackerBook({ main: { after } }));
  const sheet = book.mainSheet;
  const before = dropdownInPlace(sheet, d);
  book.edit(() => replaceDropdown(sheet, d));
  expect(dropdownInPlace(sheet, d)).toBe(true);
  expect(checkXlsx(await book.bytes())).toEqual([]);
  const refs = [...sheet.frame.descendants()]
    .filter((e) => e.name === "dataValidation")
    .map((e) => e.attr("sqref") ?? e.child("sqref")?.text);
  return { before, refs, xml: sheet.frame.src };
}

describe("our dropdown", () => {
  it("covers the column from row 2 and the list to its last label", async () => {
    const { before, refs, xml } = await placed("");
    expect([before, refs]).toEqual([false, ["D2:D1048576"]]);
    expect(xml).toContain(
      `<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="D2:D1048576"><formula1>Statuses!$A$2:$A$17</formula1>`,
    );
  });

  it("is known in the forms Google and Excel write", async () => {
    const right = "Statuses!$A$2:$A$17";
    expect((await placed(block(list("D2:D1048576", right)))).before).toBe(true);
    expect((await placed(extBlock(ext("D2:D1048576", right)))).before).toBe(
      true,
    );
    for (const wrong of [
      block(list("D2:D1000", "Statuses!$A$2:$A$1000")),
      block(list("D2:D1048576", "'Statuses'!$A$3:$A$17")),
      extBlock(ext("D2:D1048576", "Statuses!$A$2:$A$9")),
      block(list("D2:D9", right), list("D10:D1048576", right)),
    ]) {
      const { before, refs, xml } = await placed(wrong);
      expect([before, refs]).toEqual([false, ["D2:D1048576"]]);
      expect(xml).not.toContain("extLst");
    }
  });

  it("leaves the user's validations and their cells", async () => {
    const mine = list("D4:D5", `"a,b"`);
    const { refs, xml } = await placed(
      block(mine, list("D2:D3", "Statuses!$A$2:$A$17")) +
        extBlock(ext("D9", "Other!$B$1:$B$3"), ext("D7", "Statuses!$A$2:$A$5")),
    );
    expect(refs).toEqual(["D4:D5", "D2:D3 D6:D8 D10:D1048576", "D9"]);
    expect(xml).toContain(mine);
    // The user's own list from another column of the same tab is not ours.
    expect(
      (await placed(block(list("C2:C9", "Statuses!$A$2:$A$17")))).refs,
    ).toHaveLength(2);
  });

  it("goes when none belongs there, also when the user validates the whole column", async () => {
    const none = { ...D, lastRow: null };
    const ours = block(list("D2:D1048576", "Statuses!$A$2:$A$17"));
    expect(await placed(ours, none)).toMatchObject({ before: false, refs: [] });
    expect(await placed("", none)).toMatchObject({ before: true, refs: [] });
    const whole = block(list("D1:D1048576", `"a,b"`));
    expect(await placed(whole)).toMatchObject({
      before: true,
      refs: ["D1:D1048576"],
    });
  });

  it("a tab with only its header and a name that needs quotes", async () => {
    const { xml } = await placed("", {
      col: 4,
      source: "my statuses",
      lastRow: 1,
    });
    expect(xml).toContain("'my statuses'!$A$2:$A$2");
  });
});
