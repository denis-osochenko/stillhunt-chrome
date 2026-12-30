import { describe, expect, it } from "vitest";
import { ruleSpecs } from "@/tracker/colors";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { ruleFormula } from "@/tracker/formulas";
import { SEED_LABELS } from "@/tracker/labels";
import { baseTables, settingAt } from "@@/test/contracts/backend/harness";
import { FakeFile } from "@@/test/helpers/file-handle";
import {
  excelBackend,
  readRules,
  readTables,
  trackerXlsx,
} from "@@/test/helpers/excel-backend";
import { must } from "@@/test/helpers/must";
import { makeXlsx, openPackage, partText } from "@@/test/helpers/xlsx";
import { newTrackerFile } from "./create";
import { excelRuleFormula } from "./rule-formula";
import { Workbook } from "./workbook";

const SHEET = (n: number) => `xl/worksheets/sheet${n}.xml`;
const load = async (bytes: Uint8Array<ArrayBuffer>) => {
  const file = new FakeFile("t.xlsx", bytes);
  const backend = excelBackend(file);
  const result = await backend.load();
  return { file, backend, result };
};
const SPECS = ruleSpecs(SEED_LABELS, SEED_CATEGORIES);

describe("a new tracker", () => {
  it.each(["single", "history"] as const)(
    "in %s mode has nothing for the first read to change",
    async (mode) => {
      const bytes = await newTrackerFile(mode);
      const { file, result } = await load(bytes);
      expect(file.writes).toBe(0);
      expect(result.schema.statusMode).toBe(mode);
      expect(result.schema.labels).toEqual([...SEED_LABELS]);
      expect(result.schema.categories).toEqual([...SEED_CATEGORIES]);
      expect(result.rows).toEqual([]);
    },
  );

  it("has the seed, header style, frozen row, filter, dropdowns and colour rules", async () => {
    const bytes = await newTrackerFile("single");
    const wb = await Workbook.open(bytes);
    expect(wb.sheetNames).toEqual([
      "Tracker",
      "Statuses",
      "Categories",
      "Settings",
    ]);
    const main = await partText(bytes, SHEET(1));
    expect(main).toContain('<pane ySplit="1" topLeftCell="A2"');
    expect(main).toContain('<autoFilter ref="A1:H1"/>');
    expect(main).toContain(
      'sqref="D2:D5000"><formula1>Statuses!$A$2:$A$17</formula1>',
    );
    expect(await partText(bytes, SHEET(2))).toContain(
      'sqref="B2:B5000"><formula1>Categories!$A$2:$A$6</formula1>',
    );
    const rules = [
      ...(await openPackage(bytes)).xml(SHEET(1)).descendants("cfRule"),
    ];
    expect(rules.map((r) => r.first("formula")?.text())).toEqual(
      SPECS.map((s) => excelRuleFormula(s, "D")),
    );
    expect(
      rules.map((r) => wb.styles.ruleColor(Number(r.get("dxfId")))),
    ).toEqual(SPECS.map((s) => s.color));
    const sheet = must(wb.sheet("Tracker"));
    expect(wb.styles.fill(sheet.style(1, 0))).toBe("#F1F3F4");
  });

  it("has a Status dropdown only with one status per job, and follows a switch", async () => {
    const { file, backend } = await load(await newTrackerFile("history"));
    expect(await partText(file.bytes, SHEET(1))).not.toContain(
      "dataValidation",
    );
    await backend.setStatusMode("single");
    expect(await partText(file.bytes, SHEET(1))).toContain("Statuses!$A$2");
    await backend.addLabels([{ label: "Ghosted", category: "Closed" }]);
    expect(await partText(file.bytes, SHEET(1))).toContain(
      "Statuses!$A$2:$A$18",
    );
    await backend.setStatusMode("history");
    expect(await partText(file.bytes, SHEET(1))).not.toContain(
      "dataValidation",
    );
  });
});

describe("what every read brings up to date", () => {
  it("adds the missing tabs, colours and version, sorts, and then rests", async () => {
    const main = baseTables().main;
    const { file, backend, result } = await load(
      await trackerXlsx({
        main: [must(main[0]), must(main[3]), must(main[2]), must(main[1])],
      }),
    );
    expect(file.writes).toBe(1);
    expect(result.rows.map((r) => r.company)).toEqual([
      "Globex",
      "Acme",
      "Initech",
    ]);
    const tables = await readTables(file.bytes);
    expect(tables.statuses).toHaveLength(SEED_LABELS.length + 1);
    expect(settingAt(tables, "Formatting version")).toMatch(/^[0-9a-f]{8}$/);
    expect((await readRules(file.bytes)).ours).toBe(SPECS.length);
    await backend.load();
    expect(file.writes).toBe(1);
  });

  it("follows a colour and a label changed in another program", async () => {
    const { file, backend } = await load(await newTrackerFile("single"));
    const wb = await Workbook.open(file.bytes);
    const cats = must(wb.sheet("Categories"));
    cats.setStyle(2, 1, wb.styles.withFill(cats.style(2, 1), "#123456"));
    const statuses = must(wb.sheet("Statuses"));
    wb.write(statuses, 18, 0, "Ghosted");
    wb.write(statuses, 18, 1, "Closed");
    file.set(await wb.save());
    const { schema } = await backend.load();
    expect(schema.categories[0]?.color).toBe("#123456");
    const after = await Workbook.open(file.bytes);
    const rule = must(
      [...must(after.sheet("Tracker")).root.descendants("cfRule")][0],
    );
    expect(after.styles.ruleColor(Number(rule.get("dxfId")))).toBe("#123456");
    const main = await partText(file.bytes, SHEET(1));
    expect(main).toContain("RIGHT(");
    expect(main).toContain("ghosted");
    expect(main).toContain("Statuses!$A$2:$A$18");
  });

  it("does not bring back a dropdown the user removed", async () => {
    const { file, backend } = await load(await newTrackerFile("single"));
    const pkg = await openPackage(file.bytes);
    const root = pkg.xml(SHEET(1));
    root.remove(must(root.first("dataValidations")));
    pkg.touch(SHEET(1));
    file.set(await pkg.save());
    await backend.load();
    expect(file.writes).toBe(0);
  });

  it("keeps the user's conditional formatting first and ours out of its way", async () => {
    const { file } = await load(
      await trackerXlsx(baseTables(), { userRules: ["=$A2=1", "=$B2=2"] }),
    );
    const rules = [
      ...(await openPackage(file.bytes)).xml(SHEET(1)).descendants("cfRule"),
    ].map((r) => [r.int("priority"), r.first("formula")?.text()]);
    expect(rules.slice(0, 2)).toEqual([
      [1, "$A2=1"],
      [2, "$B2=2"],
    ]);
    expect(rules.map((r) => r[0])).toEqual([1, 2, 3, 4, 5, 6]);
  });

  it("leaves a file without the job columns alone", async () => {
    const file = new FakeFile(
      "t.xlsx",
      await makeXlsx({ tabs: [{ name: "Budget", rows: [["a", "b"]] }] }),
    );
    await expect(excelBackend(file).load()).rejects.toMatchObject({
      code: "SchemaInvalid",
    });
    expect(file.writes).toBe(0);
  });
});

/** What Google Sheets writes with File > Download: open-ended rules cut at row 1000, our rules by formula. */
const downloaded = () => {
  const text = (s: string): string =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const base = baseTables();
  return makeXlsx({
    tabs: [
      {
        name: "Tracker",
        rows: base.main,
        after:
          SPECS.map(
            (s, i) =>
              `<conditionalFormatting sqref="A1:G1000"><cfRule type="expression" dxfId="${i}" priority="${i + 1}"><formula>${text(ruleFormula(s, "C"))}</formula></cfRule></conditionalFormatting>`,
          ).join("") +
          '<conditionalFormatting sqref="B2:B9"><cfRule type="expression" dxfId="0" priority="5"><formula>B2=1</formula></cfRule></conditionalFormatting>' +
          '<dataValidations><dataValidation type="list" allowBlank="1" sqref="C2:C1000"><formula1>Statuses!$A$2:$A$1000</formula1></dataValidation></dataValidations>',
      },
      { name: "Statuses", rows: base.statuses ?? [] },
      {
        name: "Categories",
        rows: SEED_CATEGORIES.map((c) => [c.name, "", c.meaning]).reduce(
          (t, r) => [...t, r],
          [["Category", "Color", "Meaning"]],
        ),
        styles: { B2: 1, B3: 2, B5: 3, B6: 4 },
      },
      { name: "Settings", rows: base.settings ?? [] },
    ],
    fills: ["B6D7A8", "FFF2CC", "D9EAD3", "E8EAED"].map(
      (hex) =>
        `<fill><patternFill patternType="solid"><fgColor rgb="FF${hex}"/><bgColor rgb="FF${hex}"/></patternFill></fill>`,
    ),
    xfs: [2, 3, 4, 5].map(
      (f) => `<xf numFmtId="0" fontId="0" fillId="${f}" borderId="0"/>`,
    ),
    dxfs: SPECS.map(
      (s) =>
        `<dxf><fill><patternFill patternType="solid"><fgColor rgb="FF${s.color.slice(1)}"/><bgColor rgb="FF${s.color.slice(1)}"/></patternFill></fill></dxf>`,
    ),
  });
};

describe("a file downloaded from Google Sheets", () => {
  it("opens with its labels and colours, and keeps the user's rule and dropdown", async () => {
    const { file, backend, result } = await load(await downloaded());
    expect(result.schema.categories).toEqual([...SEED_CATEGORIES]);
    expect(result.rows).toHaveLength(3);
    const main = await partText(file.bytes, SHEET(1));
    const wb = await Workbook.open(file.bytes);
    const rules = [
      ...must(wb.sheet("Tracker")).root.descendants("cfRule"),
    ].sort((a, b) => Number(a.get("priority")) - Number(b.get("priority")));
    expect(rules.map((r) => r.first("formula")?.text())).toEqual([
      ...SPECS.map((s) => excelRuleFormula(s, "C")),
      "B2=1",
    ]);
    expect(
      rules.slice(0, 4).map((r) => wb.styles.ruleColor(Number(r.get("dxfId")))),
    ).toEqual(SPECS.map((s) => s.color));
    const list = /<dataValidations>.*<\/dataValidations>/;
    expect(list.exec(main)?.[0]).toBe(
      list.exec(await partText(await downloaded(), SHEET(1)))?.[0],
    );
    expect(file.writes).toBe(1);
    await backend.load();
    expect(file.writes).toBe(1);
  });
});
