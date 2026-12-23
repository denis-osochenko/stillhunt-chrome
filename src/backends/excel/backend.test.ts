import { describe, expect, it } from "vitest";
import { runBackendContract } from "@@/test/contracts/backend/suite";
import { createFakeFile } from "@@/test/fakes/fake-file";
import { rulesIn, tablesOf, workbookFile } from "@@/test/helpers/excel-files";
import { ExcelBackend } from "./backend";
import { newTrackerFile } from "./create";
import { validationAt } from "./rules";
import { Workbook } from "./workbook";
import { children, getAttr } from "./xml";

runBackendContract("excel", async (seed) => {
  const file = createFakeFile(
    await workbookFile({
      tables: seed.tables,
      ...(seed.formulas ? { formulas: seed.formulas } : {}),
      rules: [...(seed.ourRules ?? []), ...(seed.userRules ?? [])],
    }),
  );
  const backend = new ExcelBackend(async () => file, file.name, {
    today: () => seed.today,
    // Formatting on load is tested below; sorting on load is part of the contract.
    formatOnLoad: false,
  });
  return {
    backend,
    read: () => tablesOf(file.bytes()),
    readRules: () => rulesIn(file.bytes()),
  };
});

/** The rules' fill colours, in priority order. */
async function ruleColours(bytes: Uint8Array): Promise<(string | null)[]> {
  const book = await Workbook.open(bytes);
  return children(book.sheet(book.main).root, "conditionalFormatting")
    .flatMap((block) => children(block, "cfRule"))
    .map((rule) => book.styles.dxfFill(Number(getAttr(rule, "dxfId"))));
}

/** Another program paints the Color cell of a category. */
async function paint(
  bytes: Uint8Array,
  category: string,
  fill: string,
): Promise<Uint8Array> {
  const book = await Workbook.open(bytes);
  const tables = await tablesOf(bytes);
  const at = (tables.categories ?? []).findIndex((row) => row[0] === category);
  const entry = book.side("Categories");
  if (at < 1 || !entry) throw new Error(`no category ${category}`);
  const tab = book.sheet(entry);
  const cell = tab.ensureCell(at + 1, 1);
  tab.setStyle(cell, book.styles.derive(tab.styleOf(cell), { fill }));
  return book.save();
}

describe("ExcelBackend formatting on load", () => {
  async function tracker() {
    const file = createFakeFile(await newTrackerFile("history"));
    const backend = new ExcelBackend(async () => file, file.name);
    await backend.load();
    return { file, backend };
  }

  it("does not write a file with nothing out of place", async () => {
    const { file } = await tracker();
    expect(file.writes).toBe(0);
  });

  it("repaints the rows when a category's colour changes, then leaves the file alone", async () => {
    const { file, backend } = await tracker();
    const before = await ruleColours(file.bytes());
    expect(before).not.toContain("#123456");

    file.replace(await paint(file.bytes(), "Saved", "#123456"));
    await backend.load();
    expect(file.writes).toBe(1);
    const after = await ruleColours(file.bytes());
    expect(after).toContain("#123456");
    expect(after).toHaveLength(before.length);

    await new ExcelBackend(async () => file, file.name).load();
    expect(file.writes).toBe(1);
  });

  it("adds the status dropdown with one status per job and takes it back", async () => {
    const { file, backend } = await tracker();
    const dropdown = async () => {
      const book = await Workbook.open(file.bytes());
      return validationAt(book.sheet(book.main), 2, 3) !== null;
    };
    await backend.setStatusMode("single");
    expect(await dropdown()).toBe(true);
    await backend.setStatusMode("history");
    expect(await dropdown()).toBe(false);
  });
});
