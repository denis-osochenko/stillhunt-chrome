import { runBackendContract } from "@@/test/contracts/backend/suite";
import type { ContractSeed } from "@@/test/contracts/backend/harness";
import { FakeFile, fakeHandles } from "@@/test/fakes/excel/file";
import {
  workbookBytes,
  type BookSpec,
  type RichCell,
} from "@@/test/fakes/excel/workbook";
import { isOurFormula } from "@/tracker/formulas";
import { normalizeHex } from "@/tracker/categories";
import type { Cell } from "@/tracker/parse";
import { ExcelBackend } from "./backend";
import { TrackerFile } from "./file";
import { readDocument } from "./tables";
import { Book } from "./xlsx/book";
import { Package } from "./xlsx/package";
import { encodeText } from "./xlsx/xml";

/** Colours become fills, as the user sees them in Excel. */
function specOf(seed: ContractSeed): BookSpec {
  const { main, statuses, settings, categories } = seed.tables;
  const colours: string[] = [];
  const painted = categories?.map((row, i) =>
    row.map((c, col): Cell | RichCell => {
      const hex = i > 0 && col === 1 ? normalizeHex(String(c ?? "")) : null;
      if (hex === null) return c;
      colours.push(hex);
      return { s: colours.length };
    }),
  );
  const rules = [...(seed.userRules ?? []), ...(seed.ourRules ?? [])].map(
    (rule, i) =>
      `<conditionalFormatting sqref="A1:H99"><cfRule type="expression" priority="${i + 1}"><formula>${encodeText(rule.replace(/^=/, ""))}</formula></cfRule></conditionalFormatting>`,
  );
  return {
    sheets: [
      {
        title: "Tracker",
        rows: main.map((row, r) =>
          row.map((v, c) =>
            seed.formulas?.includes(`${r}:${c}`) ? { v, f: '"x"' } : v,
          ),
        ),
        after: rules.join(""),
      },
      ...(statuses ? [{ title: "Statuses", rows: statuses }] : []),
      ...(settings ? [{ title: "Settings", rows: settings }] : []),
      ...(painted ? [{ title: "Categories", rows: painted }] : []),
    ],
    styles: `<fills count="${colours.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${colours.map((c) => `<fill><patternFill patternType="solid"><fgColor rgb="FF${c.slice(1)}"/></patternFill></fill>`).join("")}</fills><cellXfs count="${colours.length + 1}"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>${colours.map((_, i) => `<xf numFmtId="0" fontId="0" fillId="${i + 2}" borderId="0" applyFill="1"/>`).join("")}</cellXfs>`,
  };
}

runBackendContract("excel", async (seed) => {
  const file = new FakeFile(await workbookBytes(specOf(seed)));
  const read = async (): Promise<Book> =>
    new Book(await Package.open(file.bytes));
  return {
    backend: new ExcelBackend(new TrackerFile(fakeHandles({ a: file }), "a"), {
      today: () => seed.today,
      // Formatting on load is tested in backend.test.ts.
      formatOnLoad: false,
    }),
    read: async () => readDocument(await read()).tables,
    readRules: async () => {
      const book = await read();
      const rules = book.pkg
        .root(book.main.part)
        .all("conditionalFormatting")
        .flatMap((list) => list.all("cfRule"))
        .map((rule) => rule.first("formula")?.text ?? "");
      return {
        ours: rules.filter(isOurFormula).length,
        user: rules.filter((f) => !isOurFormula(f)),
      };
    },
  };
});
