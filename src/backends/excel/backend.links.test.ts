/** A cell's hyperlink after the cell's text is changed (excel LLD §4.3). */
import { describe, expect, it } from "vitest";
import { baseTables, ref } from "@@/test/contracts/backend/harness";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import { FakeHandles } from "@@/test/fakes/excel/handles";
import {
  trackerBytes,
  type TrackerFileOptions,
} from "@@/test/fakes/excel/tracker";
import { must } from "@@/test/helpers/must";
import type { TrackerTables } from "@/tracker/parse";
import { openWorkbook } from "@/xlsx/workbook";
import { attr, elements, walk } from "@/xlsx/xml";
import { XlsxBackend } from "./backend";
import { FileSource } from "./file";

const OLD = "https://old.test/1";
const NEW = "https://new.test/2";

/** The base tracker with a Link column (H); `links` are the cells of H2..H4. */
function tables(...links: string[]): TrackerTables {
  const base = baseTables();
  return {
    ...base,
    main: base.main.map((row, r) => [
      ...row,
      r === 0 ? "Link" : (links[r - 1] ?? ""),
    ]),
  };
}

const external = (id: string, target: string) => ({
  id,
  type: "hyperlink",
  target,
  external: true as const,
});

const hyperlinks = (xml: string) => `<hyperlinks>${xml}</hyperlinks>`;

async function edited(
  stored: TrackerTables,
  options: TrackerFileOptions,
  value: string,
  column = "Link",
) {
  const handle = new FakeFileHandle(
    "Jobs.xlsx",
    await trackerBytes(stored, options),
  );
  const handles = new FakeHandles();
  await handles.put("id", handle.asHandle());
  const backend = new XlsxBackend(new FileSource(handles, "id", "Jobs.xlsx"), {
    today: () => "2026-03-15",
  });
  await backend.load();
  const at = must(stored.main[0]).indexOf(column);
  await backend.updateCells(
    ref("Globex", "Designer", 2),
    { [column]: value },
    { [column]: String(stored.main[1]?.[at] ?? "") },
  );
  const wb = await openWorkbook(handle.bytes);
  const main = must(wb.sheets[0]);
  const rels = wb.pkg.rels(main.path);
  const links = [...walk(wb.worksheet(main).root)]
    .filter((el) => el.local === "hyperlink")
    .map((el) => {
      const id = attr(el, "r:id");
      const rel = rels.find((r) => r.id === id);
      return [attr(el, "ref"), rel?.target ?? attr(el, "location")];
    })
    .sort();
  const lists = elements(wb.worksheet(main).root, "hyperlinks").length;
  return { links, lists, rels };
}

describe("XlsxBackend and hyperlinks", () => {
  const one: TrackerFileOptions = {
    after: hyperlinks('<hyperlink ref="H2" r:id="rId1" display="old"/>'),
    rels: [external("rId1", OLD)],
  };

  it("points a job's link at its new address", async () => {
    const { links, rels } = await edited(tables(OLD), one, NEW);
    expect(links).toEqual([["H2", NEW]]);
    expect(rels.filter((r) => r.external).map((r) => r.target)).toEqual([NEW]);
  });

  it("does so when the cell shows other words", async () => {
    const { links } = await edited(tables("Apply here"), one, NEW);
    expect(links).toEqual([["H2", NEW]]);
  });

  it("writes an address Excel can read", async () => {
    const { links } = await edited(
      tables(OLD),
      one,
      "https://new.test/a b?x=1&y=2",
    );
    expect(links).toEqual([["H2", "https://new.test/a%20b?x=1&y=2"]]);
  });

  it.each(["", "ask Ann", `https://new.test/${"a".repeat(2100)}`])(
    "takes the link away when the text is no address: %.20s",
    async (value) => {
      const { links, lists, rels } = await edited(tables(OLD), one, value);
      expect(links).toEqual([]);
      expect(lists).toBe(0);
      expect(rels.filter((r) => r.external)).toEqual([]);
    },
  );

  it("takes away a link to a place in the file", async () => {
    const { links } = await edited(
      tables("see stats"),
      { after: hyperlinks('<hyperlink ref="H2" location="Settings!A1"/>') },
      NEW,
    );
    expect(links).toEqual([]);
  });

  it("leaves another cell that shares the address", async () => {
    const { links } = await edited(
      tables(OLD, OLD),
      {
        after: hyperlinks(
          '<hyperlink ref="H2" r:id="rId1"/><hyperlink ref="H3" r:id="rId1"/>',
        ),
        rels: [external("rId1", OLD)],
      },
      NEW,
    );
    expect(links).toEqual([
      ["H2", NEW],
      ["H3", OLD],
    ]);
  });

  it("keeps the rest of a link over several cells", async () => {
    const { links } = await edited(
      tables(OLD, OLD, OLD),
      {
        after: hyperlinks('<hyperlink ref="G1:I4" r:id="rId1"/>'),
        rels: [external("rId1", OLD)],
      },
      NEW,
    );
    expect(links).toEqual([
      ["G1:I1", OLD],
      ["G2", OLD],
      ["G3:I4", OLD],
      ["H2", NEW],
      ["I2", OLD],
    ]);
  });

  it("keeps the link of another column whose text is not its address", async () => {
    const { links } = await edited(
      tables(),
      {
        after: hyperlinks('<hyperlink ref="A2" r:id="rId1"/>'),
        rels: [external("rId1", "https://globex.test/")],
      },
      "Globex Corp",
      "Company",
    );
    expect(links).toEqual([["A2", "https://globex.test/"]]);
  });

  it("follows a typed address in any column", async () => {
    const stored = tables();
    must(stored.main[1])[5] = OLD;
    const { links } = await edited(
      stored,
      {
        after: hyperlinks('<hyperlink ref="F2" r:id="rId1"/>'),
        rels: [external("rId1", OLD)],
      },
      NEW,
      "Notes",
    );
    expect(links).toEqual([["F2", NEW]]);
  });
});
