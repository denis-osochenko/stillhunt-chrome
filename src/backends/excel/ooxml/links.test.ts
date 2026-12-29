import { describe, expect, it } from "vitest";
import { simpleXlsx, REL_NS } from "@@/test/helpers/xlsx";
import { pointLink } from "./links";
import { Workbook } from "./workbook";
import { serializeXml } from "./xml";

const RELS = "xl/worksheets/_rels/sheet1.xml.rels";
const rel = (id: string, target: string) =>
  `<Relationship Id="${id}" Type="${REL_NS}/hyperlink" Target="${target}" TargetMode="External"/>`;

async function linked(links: string) {
  const wb = await Workbook.open(
    await simpleXlsx({
      sheets: [
        {
          title: "Tracker",
          rowsXml: '<row r="2"><c r="C2"/></row>',
          tail: `<hyperlinks>${links}</hyperlinks>`,
        },
      ],
      extra: {
        [RELS]: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rel("rId1", "https://old.test/")}</Relationships>`,
      },
    }),
  );
  const [sheet] = wb.sheets;
  if (!sheet) throw new Error("No sheet.");
  const point = async (row: number, address: string) => {
    pointLink(wb, sheet, row, 2, address);
    const saved = await Workbook.open(await wb.save());
    const xml = serializeXml(saved.parts.xml("xl/worksheets/sheet1.xml"));
    return {
      links: [...xml.matchAll(/<hyperlink [^>]*>/g)].map(([el]) => el),
      list: xml.includes("<hyperlinks"),
      rels: serializeXml(saved.parts.xml(RELS)),
    };
  };
  return { wb, point };
}

describe("pointLink", () => {
  it("points the link of a cell at the new address", async () => {
    const { point } = await linked(
      '<hyperlink ref="A2" r:id="rId1"/><hyperlink ref="C2" r:id="rId1" tooltip="Old" display="Old"/>',
    );
    const { links, rels } = await point(2, "https://new.test/?a=1&b=2");
    expect(links).toEqual([
      '<hyperlink ref="A2" r:id="rId1"/>',
      '<hyperlink ref="C2" r:id="rId2"/>',
    ]);
    expect(rels).toContain(rel("rId1", "https://old.test/"));
    expect(rels).toContain(rel("rId2", "https://new.test/?a=1&amp;b=2"));
  });

  it.each(["", "ask Jo", "javascript:alert(1)"])(
    "takes the link away for %j",
    async (address) => {
      const { point } = await linked('<hyperlink ref="C2" r:id="rId1"/>');
      const { links, list } = await point(2, address);
      expect(links).toEqual([]);
      expect(list).toBe(false);
    },
  );

  it("leaves the other cells of a link alone", async () => {
    const { point } = await linked('<hyperlink ref="B2:D6" r:id="rId1"/>');
    const { links } = await point(4, "https://new.test/");
    expect(links).toEqual([
      '<hyperlink ref="B2:D3" r:id="rId1"/>',
      '<hyperlink ref="B5:D6" r:id="rId1"/>',
      '<hyperlink ref="B4" r:id="rId1"/>',
      '<hyperlink ref="D4" r:id="rId1"/>',
      '<hyperlink ref="C4" r:id="rId2"/>',
    ]);
  });

  it("changes nothing for a cell without a link", async () => {
    const { wb } = await linked('<hyperlink ref="A2" r:id="rId1"/>');
    const [sheet] = wb.sheets;
    if (sheet) pointLink(wb, sheet, 2, 2, "https://new.test/");
    expect(wb.parts.changed).toBe(false);
  });
});
