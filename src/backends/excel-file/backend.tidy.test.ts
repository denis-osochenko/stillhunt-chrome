import { describe, expect, it } from "vitest";
import {
  excelTracker,
  fileRules,
  fileTables,
} from "@@/test/helpers/excel-backend";
import {
  buildXlsx,
  packageProblems,
  readParts,
  sheetXml,
} from "@@/test/helpers/workbook";
import { richXlsx } from "@@/test/helpers/rich-workbook";
import { baseTables } from "@@/test/contracts/backend/harness";
import type { TrackerTables } from "@/tracker/parse";

const MAIN = "xl/worksheets/sheet1.xml";

async function tidied(
  tables: TrackerTables = baseTables(),
  damage?: (parts: Record<string, string>) => void,
) {
  const tracker = excelTracker(
    { tables, today: "2026-03-15" },
    { tidyOnLoad: true },
  );
  await tracker.backend.load();
  if (damage) {
    const parts = readParts(tracker.file.bytes);
    damage(parts);
    tracker.file.change(buildXlsx(parts));
  }
  return tracker;
}

/** One load writes once; the next finds nothing to do. */
async function fixesOnce(tracker: Awaited<ReturnType<typeof tidied>>) {
  const before = tracker.file.writables.closed;
  await tracker.backend.load();
  expect(tracker.file.writables.closed).toBe(before + 1);
  expect(packageProblems(tracker.file.bytes)).toEqual([]);
  await tracker.backend.load();
  expect(tracker.file.writables.closed).toBe(before + 1);
}

const edit = (from: string | RegExp, to: string, part = MAIN) => {
  return (parts: Record<string, string>) => {
    const old = parts[part] as string;
    expect(old).toMatch(from);
    parts[part] = old.replace(from, to);
  };
};

describe("tidying on load", () => {
  it("takes a reference from another tab along with the row it sorts", async () => {
    const tracker = excelTracker(
      { tables: baseTables(), today: "2026-03-15" },
      { tidyOnLoad: true },
      richXlsx({
        rows: [
          ["Company", "Title", "Status"],
          ["Old", "Dev", "Rejected"],
          ["New", "Dev", "Offer"],
        ],
        others: {
          Extra: sheetXml([[{ f: "Tracker!A2", v: "Old", t: "str" }]]),
        },
      }),
    );
    await tracker.backend.load();
    const parts = readParts(tracker.file.bytes);
    expect(Object.values(parts).join("")).toContain("<f>Tracker!A3</f>");
  });

  it("sorts unsorted rows once", async () => {
    const tables = baseTables();
    tables.main.reverse();
    tables.main.unshift(tables.main.pop() as never);
    const tracker = excelTracker(
      { tables, today: "2026-03-15" },
      { tidyOnLoad: true },
    );
    await fixesOnce(tracker);
    const { main } = await fileTables(tracker.file.bytes);
    expect(main.slice(1).map((r) => r[0])).toEqual([
      "Globex",
      "Acme",
      "Initech",
    ]);
  });

  it("adds missing tabs with their seed", async () => {
    const tracker = excelTracker(
      { tables: { main: baseTables().main }, today: "2026-03-15" },
      { tidyOnLoad: true },
    );
    await fixesOnce(tracker);
    const tables = await fileTables(tracker.file.bytes);
    expect(tables.statuses?.length).toBeGreaterThan(5);
    expect(tables.categories?.[1]).toEqual([
      "Offer",
      "#B6D7A8",
      expect.any(String),
    ]);
    expect(tables.settings?.[0]).toEqual(["Key", "Value"]);
  });

  it("follows a changed Categories fill", async () => {
    const tracker = await tidied(
      baseTables(),
      edit(/FFB6D7A8/g, "FF112233", "xl/styles.xml"),
    );
    await fixesOnce(tracker);
  });

  it("puts a removed rule back", async () => {
    const tracker = await tidied(
      baseTables(),
      edit(/<conditionalFormatting.*?<\/conditionalFormatting>/, ""),
    );
    await fixesOnce(tracker);
    expect((await fileRules(tracker.file.bytes)).ours).toBe(4);
  });

  it("puts a drifted dropdown right", async () => {
    const tracker = await tidied(
      baseTables(),
      edit("Statuses!$A$2:$A$1000", "Statuses!$A$5:$A$1003"),
    );
    await fixesOnce(tracker);
    expect(readParts(tracker.file.bytes)[MAIN]).toContain(
      "Statuses!$A$2:$A$1000",
    );
  });

  it("leaves a user's own dropdown alone", async () => {
    const tracker = await tidied(
      baseTables(),
      edit("Statuses!$A$2:$A$1000", '"mine,yours"'),
    );
    await tracker.backend.load();
    expect(readParts(tracker.file.bytes)[MAIN]).toContain('"mine,yours"');
    expect(tracker.file.writables.closed).toBe(1);
  });

  it("does not write a file that does not read cleanly", async () => {
    const tracker = excelTracker(
      { tables: { main: [["Foo"], ["x"]] }, today: "2026-03-15" },
      { tidyOnLoad: true },
    );
    await expect(tracker.backend.load()).rejects.toMatchObject({
      code: "SchemaInvalid",
    });
    expect(tracker.file.writables.opened).toBe(0);
  });
});
