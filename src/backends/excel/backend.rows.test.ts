/** A file Stillhunt accepted stays usable after its own saves (excel LLD §6). */
import { describe, expect, it } from "vitest";
import {
  baseTables,
  expectTrackerError,
  NEW_ROW,
} from "@@/test/contracts/backend/harness";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import { FakeHandles } from "@@/test/fakes/excel/handles";
import {
  trackerBytes,
  type TrackerFileOptions,
} from "@@/test/fakes/excel/tracker";
import { buildPackage } from "@@/test/fakes/excel/workbook";
import { must } from "@@/test/helpers/must";
import { openWorkbook, type Workbook } from "@/xlsx/workbook";
import { elements, textOf, walk, attr } from "@/xlsx/xml";
import { XlsxBackend } from "./backend";
import { FileSource } from "./file";
import { excelProvider } from "./provider";
import { takenTabName } from "./tables";

async function onFile(bytes: Uint8Array) {
  const handle = new FakeFileHandle("Jobs.xlsx", bytes);
  const handles = new FakeHandles();
  await handles.put("id", handle.asHandle());
  const backend = new XlsxBackend(new FileSource(handles, "id", "Jobs.xlsx"), {
    today: () => "2026-03-15",
  });
  return { handle, handles, backend };
}

const seeded = async (options: TrackerFileOptions) =>
  onFile(await trackerBytes(baseTables(), options));

const mainOf = async (bytes: Uint8Array) => {
  const wb = await openWorkbook(bytes);
  return wb.worksheet(must(wb.sheets[0]));
};

const add = (backend: XlsxBackend, company: string) =>
  backend.insertRow({ ...NEW_ROW, company });

describe("XlsxBackend and the user's own rules", () => {
  it.each([
    ["COUNTIF($A2:$A$4,$A2)>1", "COUNTIF($A2:$A$6,$A2)>1"],
    ["COUNTIF($A2:$A$1000,$A2)>1", "COUNTIF($A2:$A$1002,$A2)>1"],
    ["COUNTIF($A$2:$A2,$A2)>1", "COUNTIF($A$2:$A2,$A2)>1"],
  ])("can still read the file after adding jobs: %s", async (before, after) => {
    const { handle, backend } = await seeded({
      after: `<conditionalFormatting sqref="A2:A4"><cfRule type="expression" priority="9"><formula>${before.replace(">", "&gt;")}</formula></cfRule></conditionalFormatting>`,
    });
    await backend.load();
    await add(backend, "Vandelay");
    await backend.load();
    await add(backend, "Hooli");
    await backend.load();
    const root = (await mainOf(handle.bytes)).root;
    const formulas = [...walk(root)]
      .filter((el) => el.local === "formula")
      .map((el) => textOf(el));
    expect(formulas).toContain(after);
  });
});

describe("XlsxBackend and a link over a whole column", () => {
  it("adds a job without a link for every row of the file", async () => {
    const { handle, backend } = await seeded({
      after:
        '<hyperlinks><hyperlink ref="A1:A1048576" r:id="rId1"/></hyperlinks>',
      rels: [
        {
          id: "rId1",
          type: "hyperlink",
          target: "https://jobs.test/",
          external: true as const,
        },
      ],
    });
    await backend.load();
    await add(backend, "Vandelay");
    await backend.load();
    const links = [...walk((await mainOf(handle.bytes)).root)].filter(
      (el) => el.local === "hyperlink",
    );
    expect(links.map((l) => attr(l, "ref"))).toEqual(["A1:A1048576"]);
    expect(handle.bytes.length).toBeLessThan(20_000);
    expect(
      elements((await mainOf(handle.bytes)).root, "hyperlinks"),
    ).toHaveLength(1);
  });
});

describe("XlsxBackend and a job table named as another tab", () => {
  const HEAD = [["Company", "Title", "Status"]];

  it.each(["Settings", "Categories", "statuses "])(
    "refuses a first tab named %j and writes nothing",
    async (name) => {
      const bytes = await buildPackage({ sheets: [{ name, rows: HEAD }] });
      const { handle, handles, backend } = await onFile(bytes);
      await expectTrackerError(backend.load(), "FileProblem");
      await expectTrackerError(add(backend, "Vandelay"), "FileProblem");
      await expect(excelProvider({ handles }).inspect("id")).rejects.toThrow(
        `a job table on a tab named “${name}”`,
      );
      expect(handle.bytes).toBe(bytes);
    },
  );
});

describe("takenTabName", () => {
  const sheet = (name: string, path: string, kind = "worksheet") => ({
    name,
    path,
    kind: kind as "worksheet",
  });
  const main = sheet("Tracker", "1");

  it("names a chart sheet standing where a tab would be added", () => {
    const wb = { sheets: [main, sheet("Statuses", "2", "chartsheet")] };
    expect(takenTabName({ wb: wb as Workbook, main, tabs: {} })).toBe(
      "a chart or macro on a tab named “Statuses”",
    );
  });

  it("is content with tabs that are there or missing", () => {
    const settings = sheet("Settings", "2");
    const wb = { sheets: [main, settings] } as Workbook;
    expect(takenTabName({ wb, main, tabs: { settings } })).toBeNull();
  });
});
