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
import { settingsTable } from "@/tracker/tabs";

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

const sheetNames = (bytes: Uint8Array): string[] =>
  [
    ...(readParts(bytes)["xl/workbook.xml"] as string).matchAll(
      /<sheet [^>]*?name="([^"]*)"/g,
    ),
  ].map((m) => m[1] as string);

const JOB_ROWS = [
  ["Company", "Title", "Status"],
  ["Acme", "Dev", "Saved"],
];

describe("a main tab that has a side tab's name", () => {
  it.each(["Statuses", "Categories", "Settings", "statuses"])(
    "adds the other tab once beside %s",
    async (name) => {
      const parts = readParts(richXlsx({ rows: JOB_ROWS }));
      parts["xl/workbook.xml"] = (parts["xl/workbook.xml"] as string).replace(
        'name="Tracker"',
        `name="${name}"`,
      );
      const tracker = excelTracker(
        { tables: baseTables(), today: "2026-03-15" },
        { tidyOnLoad: true },
        buildXlsx(parts),
      );
      await fixesOnce(tracker);
      await tracker.backend.load();
      const names = sheetNames(tracker.file.bytes);
      expect(names).toHaveLength(4);
      expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(4);
      // A dropdown's source must quote a name with a space in it.
      const all = Object.values(readParts(tracker.file.bytes)).join("");
      const sources = [...all.matchAll(/<formula1>([^<]*)</g)].map((m) => m[1]);
      for (const source of sources)
        expect(source).toMatch(/^('[^']+'|\w+)!\$A\$2:\$A\$1000$/);
      expect(sources.length).toBeGreaterThan(0);
    },
  );

  it("does not reuse the name of a chart sheet", async () => {
    const parts = readParts(richXlsx({ rows: JOB_ROWS }));
    const add = (part: string, from: string, to: string) => {
      expect(parts[part]).toContain(from);
      parts[part] = (parts[part] as string).replace(from, to + from);
    };
    add(
      "xl/workbook.xml",
      "</sheets>",
      '<sheet name="Statuses" sheetId="9" r:id="rId99"/>',
    );
    add(
      "xl/_rels/workbook.xml.rels",
      "</Relationships>",
      '<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/chartsheet" Target="chartsheets/sheet1.xml"/>',
    );
    add(
      "[Content_Types].xml",
      "</Types>",
      '<Override PartName="/xl/chartsheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.chartsheet+xml"/>',
    );
    parts["xl/chartsheets/sheet1.xml"] =
      '<chartsheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>';
    const tracker = excelTracker(
      { tables: baseTables(), today: "2026-03-15" },
      { tidyOnLoad: true },
      buildXlsx(parts),
    );
    await fixesOnce(tracker);
    expect(sheetNames(tracker.file.bytes)).toContain("Statuses (2)");
  });
});

describe("a dropdown of ours in the x14 form", () => {
  const x14 = (source: string) => (parts: Record<string, string>) => {
    // Single mode has put a plain one there; history mode has none.
    parts[MAIN] = (parts[MAIN] as string).replace(
      /<dataValidations[^]*<\/dataValidations>/,
      "",
    );
    edit(
      "</worksheet>",
      `<extLst><ext uri="{CCE6A557-97BC-4b89-ADB6-D9C93CAAB3DF}" xmlns:x14="http://schemas.microsoft.com/office/spreadsheetml/2009/9/main"><x14:dataValidations count="1" xmlns:xm="http://schemas.microsoft.com/office/excel/2006/main"><x14:dataValidation type="list" allowBlank="1"><x14:formula1><xm:f>${source}</xm:f></x14:formula1><xm:sqref>C2:C1048576</xm:sqref></x14:dataValidation></x14:dataValidations></ext></extLst></worksheet>`,
    )(parts);
  };
  const single = () => baseTables();
  const history = () => {
    const tables = baseTables();
    tables.settings = settingsTable({ statusMode: "history" });
    return tables;
  };
  const count = (bytes: Uint8Array) =>
    ((readParts(bytes)[MAIN] as string).match(/<(x14:)?dataValidation /g) ?? [])
      .length;

  it("is taken away in history mode", async () => {
    const tracker = await tidied(history(), x14("Statuses!$A$2:$A$1000"));
    await fixesOnce(tracker);
    expect(count(tracker.file.bytes)).toBe(0);
    expect(readParts(tracker.file.bytes)[MAIN]).not.toContain("extLst");
  });

  it("is replaced, not doubled, when its source drifted", async () => {
    const tracker = await tidied(single(), x14("Statuses!$A$5:$A$1003"));
    await fixesOnce(tracker);
    expect(count(tracker.file.bytes)).toBe(1);
    expect(readParts(tracker.file.bytes)[MAIN]).toContain("Statuses!$A$2:");
  });
});
