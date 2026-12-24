import { normalizeHex } from "@/tracker/categories";
import type { Cell } from "@/tracker/parse";
import { runBackendContract } from "@@/test/contracts/backend/suite";
import { FakeDisk } from "@@/test/fakes/excel/file-handle";
import { buildXlsx, esc, fillXml, readXlsx } from "@@/test/helpers/xlsx";
import { ExcelBackend } from "./backend";
import { LocalFile } from "./local-file";

runBackendContract("excel", async (seed) => {
  const colors = (seed.tables.categories ?? []).map((row, i) =>
    i === 0 ? null : normalizeHex(String(row[1] ?? "")),
  );
  const fills = colors.filter((c): c is string => c !== null);
  const styles: Record<string, number> = {};
  colors.forEach((c, i) => {
    if (c !== null) styles[`B${i + 1}`] = fills.indexOf(c) + 1;
  });
  const rule = (formula: string, i: number): string =>
    `<conditionalFormatting sqref="A2:A9"><cfRule type="expression" priority="${i + 1}"><formula>${esc(formula.replace(/^=/, ""))}</formula></cfRule></conditionalFormatting>`;
  const cells: Record<string, string> = {};
  for (const key of seed.formulas ?? []) {
    const [r, c] = key.split(":").map(Number) as [number, number];
    const ref = String.fromCharCode(65 + c) + (r + 1);
    const value = String(seed.tables.main[r]?.[c] ?? "");
    cells[ref] =
      `<c r="${ref}" t="str"><f>A1&amp;B1</f><v>${esc(value)}</v></c>`;
  }
  const side = (
    name: string,
    rows: Cell[][] | undefined,
  ): { name: string; rows: Cell[][] }[] => (rows ? [{ name, rows }] : []);
  const disk = new FakeDisk(
    await buildXlsx({
      sheets: [
        {
          name: "Tracker",
          rows: seed.tables.main,
          cells,
          tail: [...(seed.userRules ?? []), ...(seed.ourRules ?? [])]
            .map(rule)
            .join(""),
        },
        ...side("Statuses", seed.tables.statuses),
        ...side("Settings", seed.tables.settings),
        ...side(
          "Categories",
          // The colour is the fill; text in that cell is not read.
          seed.tables.categories?.map((r, i) =>
            i === 0 ? r : [r[0] ?? "", "", r[2] ?? ""],
          ),
        ).map((s) => ({ ...s, styles })),
      ],
      fills: fills.map(fillXml).join(""),
      xfs: fills
        .map(
          (_, i) =>
            `<xf numFmtId="0" fontId="0" fillId="${i + 2}" borderId="0" applyFill="1"/>`,
        )
        .join(""),
    }),
  );
  return {
    // Tabs, colours and dropdowns on a read are tested below; sorting is part of the contract.
    backend: new ExcelBackend(async () => new LocalFile(disk.handle), {
      today: () => seed.today,
      tidy: false,
    }),
    read: async () => (await readXlsx(disk.bytes)).tables,
    readRules: async () => (await readXlsx(disk.bytes)).rules,
  };
});
