import { describe, expect, it } from "vitest";
import { createFakeFile } from "@@/test/fakes/fake-file";
import { partText, row, s, xlsx } from "@@/test/helpers/xlsx-parts";
import { ExcelBackend } from "./backend";

const SHEET = "xl/worksheets/sheet1.xml";
const RELS = "xl/worksheets/_rels/sheet1.xml.rels";
const OLD = "https://old.example/Acme";
const NEW = "https://new.example/?a=1&b=2";

const rels = (targets: string[]) =>
  `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${targets
    .map(
      (t, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${t}" TargetMode="External"/>`,
    )
    .join("")}</Relationships>`;

/** One or two jobs; `links` are the <hyperlink> elements, `targets` their rId1… */
async function tracker(opts: {
  link?: string;
  links: string;
  targets?: string[];
  second?: boolean;
}) {
  const { link = OLD, links, targets = [OLD], second = false } = opts;
  const jobRow = (r: number, company: string) =>
    row(
      r,
      s(`A${r}`, company),
      s(`B${r}`, "Engineer"),
      s(`C${r}`, "Saved"),
      s(`D${r}`, link),
    );
  const file = createFakeFile(
    await xlsx({
      sheets: [
        {
          name: "Tracker",
          body: `<sheetData>${row(1, s("A1", "Company"), s("B1", "Title"), s("C1", "Status"), s("D1", "Link"))}${jobRow(2, "Acme")}${second ? jobRow(3, "Globex") : ""}</sheetData><hyperlinks>${links}</hyperlinks>`,
        },
      ],
      parts: { [RELS]: rels(targets) },
    }),
  );
  const backend = new ExcelBackend(async () => file, file.name);
  const { rows } = await backend.load();
  const acme = rows.find((r) => r.company === "Acme");
  if (!acme) throw new Error("no job");
  let ref = acme.ref;
  const edit = async (column: string, from: string, to: string) => {
    ref = await backend.updateCells(ref, { [column]: to }, { [column]: from });
    return {
      sheet: (await partText(file.bytes(), SHEET)) ?? "",
      rels: (await partText(file.bytes(), RELS)) ?? "",
    };
  };
  return { edit };
}

/** ref → target of every hyperlink of the main tab. */
function linksOf(parts: { sheet: string; rels: string }) {
  const targets = new Map(
    [...parts.rels.matchAll(/<Relationship [^>]*>/g)].map(([el]) => [
      /Id="([^"]+)"/.exec(el)?.[1],
      /Target="([^"]+)"/.exec(el)?.[1]?.replace(/&amp;/g, "&"),
    ]),
  );
  return Object.fromEntries(
    [...parts.sheet.matchAll(/<hyperlink [^>]*>/g)].map(([el]) => [
      /ref="([^"]+)"/.exec(el)?.[1],
      targets.get(/r:id="([^"]+)"/.exec(el)?.[1]),
    ]),
  );
}

const ON_D2 = '<hyperlink ref="D2" r:id="rId1"/>';

describe("hyperlinks of a cell that is written over", () => {
  it("follows a changed Link, and drops the old address", async () => {
    const t = await tracker({ links: ON_D2 });
    const parts = await t.edit("Link", OLD, NEW);
    expect(linksOf(parts)).toEqual({ D2: NEW });
    expect(parts.rels).toContain('TargetMode="External"');
    expect(parts.rels).toContain("?a=1&amp;b=2");
    expect(parts.rels).not.toContain("old.example");
  });

  it("goes with a cleared Link", async () => {
    const t = await tracker({ links: ON_D2 });
    const parts = await t.edit("Link", OLD, "");
    expect(parts.sheet).not.toContain("hyperlink");
    expect(parts.rels).not.toContain("old.example");
  });

  it("follows the Link column whatever text the cell showed, fragment and all", async () => {
    const t = await tracker({
      link: "Job posting",
      links:
        '<hyperlink ref="D2" r:id="rId1" location="apply" display="Job posting"/>',
    });
    const parts = await t.edit("Link", "Job posting", NEW);
    expect(linksOf(parts)).toEqual({ D2: NEW });
    expect(parts.sheet).not.toContain("location=");
    expect(parts.sheet).not.toContain("display=");
  });

  it("is removed when the new Link is no web address", async () => {
    const t = await tracker({ links: ON_D2 });
    const parts = await t.edit("Link", OLD, "ask Sam");
    expect(parts.sheet).not.toContain("hyperlink");
  });

  it("stays on the other cells of a range that shares it", async () => {
    const t = await tracker({
      links: '<hyperlink ref="D2:D3" r:id="rId1"/>',
      second: true,
    });
    const parts = await t.edit("Link", OLD, NEW);
    expect(linksOf(parts)).toEqual({ D2: NEW, D3: OLD });
  });

  it("stays on a renamed company that linked somewhere else", async () => {
    const t = await tracker({ links: '<hyperlink ref="A2" r:id="rId1"/>' });
    const parts = await t.edit("Company", "Acme", "Acme Ltd");
    expect(linksOf(parts)).toEqual({ A2: OLD });
  });

  it("follows any cell whose text was the address itself", async () => {
    const t = await tracker({
      link: "",
      links: '<hyperlink ref="A2" r:id="rId1"/>',
      targets: ["https://acme.example/"],
    });
    await t.edit("Company", "Acme", "https://acme.example");
    const parts = await t.edit("Company", "https://acme.example", "Acme");
    expect(parts.sheet).not.toContain("hyperlink");
  });
});
