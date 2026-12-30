import { describe, expect, it } from "vitest";
import { trackerBook } from "@@/test/fakes/excel/tracker-book";
import { checkXlsx } from "@@/test/helpers/check-xlsx";
import { must } from "@@/test/helpers/must";
import { parseDocument } from "../ops/table-ops";
import { Book } from "./book";
import { escape } from "./ooxml/xml";
import { expectedRules, replaceRules, rulesInPlace } from "./rule-parts";

const USER = `<conditionalFormatting sqref="A2:A9"><cfRule type="expression" dxfId="0" priority="3"><formula>$A2="Acme"</formula></cfRule></conditionalFormatting>`;
async function withRules(after = USER) {
  const book = await Book.open(
    trackerBook({
      main: { after },
      book: { dxfs: [`<dxf><font><b/></font></dxf>`] },
    }),
  );
  const { schema } = parseDocument(book.doc);
  const rules = expectedRules(schema, must(book.doc.tables.main[0]));
  return { book, rules, sheet: book.mainSheet, styles: book.wb.styles };
}

describe("our colour rules", () => {
  it("come after the user's, with priorities behind them and over all columns", async () => {
    const { book, rules, sheet, styles } = await withRules();
    expect(rulesInPlace(sheet, styles, rules)).toBe(false);
    replaceRules(sheet, styles, rules);
    expect(rulesInPlace(sheet, styles, rules)).toBe(true);
    const blocks = sheet.frame.all("conditionalFormatting");
    expect(blocks.map((b) => b.attr("sqref"))).toEqual([
      "A2:A9",
      ...rules.map(() => "A1:H1048576"),
    ]);
    expect(blocks.map((b) => b.children[0]?.attr("priority"))).toEqual([
      "3",
      "4",
      "5",
      "6",
      "7",
    ]);
    expect(checkXlsx(await book.bytes())).toEqual([]);
  });

  it("are the same when another program spaced or quoted them anew", async () => {
    const { rules, sheet, styles } = await withRules("");
    replaceRules(sheet, styles, rules);
    const f = must(sheet.frame.child("conditionalFormatting")?.children[0]);
    const el = must(f.child("formula"));
    sheet.editFrame([
      {
        start: el.openEnd,
        end: el.closeStart,
        text: escape(el.text.replaceAll(",ROW()", ", ROW( )")),
      },
    ]);
    expect(rulesInPlace(sheet, styles, rules)).toBe(true);
  });

  it("differ by order, colour and area", async () => {
    const { rules, sheet, styles } = await withRules("");
    replaceRules(sheet, styles, rules);
    const [first, ...rest] = rules as [(typeof rules)[0]];
    for (const other of [
      [...rest, first],
      [{ ...first, color: "#000000" }, ...rest],
      [{ ...first, area: "A1:I1048576" }, ...rest],
      rest,
    ])
      expect(rulesInPlace(sheet, styles, other)).toBe(false);
  });

  it("leave a user's rule that shares their block", async () => {
    const { rules, sheet, styles } = await withRules(
      USER.replace(
        "</conditionalFormatting>",
        `<cfRule type="expression" priority="1"><formula>AND(N("stillhunt:v1")=0,ROW()&lt;1)</formula></cfRule></conditionalFormatting>`,
      ),
    );
    replaceRules(sheet, styles, rules);
    expect(sheet.frame.src.match(/<cfRule/g)).toHaveLength(rules.length + 1);
    expect(sheet.frame.src).toContain(`$A2="Acme"`);
    replaceRules(sheet, styles, []);
    expect(sheet.frame.src.match(/<cfRule/g)).toHaveLength(1);
  });

  it("there are none without a Status column", async () => {
    const { book } = await withRules();
    const { schema } = parseDocument(book.doc);
    const columns = { ...schema.columns };
    delete columns.Status;
    expect(expectedRules({ ...schema, columns }, ["Company"])).toEqual([]);
  });
});
