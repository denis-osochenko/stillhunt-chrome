import { PRODUCT_NAME } from "@/config";
import { describe, expect, it } from "vitest";
import { runBackendContract } from "@@/test/contracts/backend/suite";
import {
  excelTracker,
  fileRules,
  fileTables,
} from "@@/test/helpers/excel-backend";
import {
  buildXlsx,
  fixtureXlsx,
  packageProblems,
  readParts,
} from "@@/test/helpers/workbook";
import { baseTables, NEW_ROW, ref } from "@@/test/contracts/backend/harness";

runBackendContract("excel-file", async (seed) => {
  const { file, backend } = excelTracker(seed);
  return {
    backend,
    read: () => fileTables(file.bytes),
    readRules: () => fileRules(file.bytes),
  };
});

const tidying = () =>
  excelTracker(
    { tables: baseTables(), today: "2026-03-15" },
    { tidyOnLoad: true },
  );

describe("excel backend", () => {
  it("keeps the rules of §1: a second load after each operation writes nothing", async () => {
    const { file, backend } = tidying();
    const globex = ref("Globex", "Designer", 2);
    const operations: (() => Promise<unknown>)[] = [
      () => backend.load(),
      () => backend.insertRow(NEW_ROW),
      () => backend.setStatus(globex, "Offer", ["Saved"]),
      () =>
        backend.updateCells(
          ref("Acme", "Engineer", 4),
          { "Updated on": "2026-03-20", Notes: "" },
          {},
        ),
      () => backend.addLabels([{ label: "Ghosted", category: "Closed" }]),
      () => backend.setStatusMode("history"),
      () => backend.setSetting("freshHours", "24"),
      () => backend.ensureSchema(),
      () => backend.ensureFormatting(),
    ];
    for (const operation of operations) {
      await operation();
      await backend.load();
      expect(packageProblems(file.bytes)).toEqual([]);
      const written = file.writables.closed;
      await backend.load();
      expect(file.writables.closed).toBe(written);
    }
  });

  it("returns the stamp of the file it read", async () => {
    const { file, backend } = tidying();
    const { fileStamp } = await backend.load();
    expect(fileStamp).toBe(`${file.lastModified}:${file.bytes.length}`);
  });

  it("refuses a file it can't keep, on a load and on a write", async () => {
    const { file, backend } = tidying();
    const parts = readParts(file.bytes);
    parts["xl/vbaProject.bin"] = "x";
    file.change(buildXlsx(parts));
    const refused = {
      code: "FileProblem",
      message: `Can't use “Job tracker.xlsx”: it contains macros, which ${PRODUCT_NAME} can't keep safely`,
    };
    await expect(backend.load()).rejects.toMatchObject(refused);
    await expect(backend.insertRow(NEW_ROW)).rejects.toMatchObject(refused);
    expect(file.writables.opened).toBe(0);
  });

  it("calls a file without Company and Title not a tracker when it knows its name", async () => {
    const { backend } = excelTracker(
      { tables: { main: [["Foo"]] }, today: "2026-03-15" },
      { fileName: "Plain.xlsx" },
    );
    await expect(backend.load()).rejects.toMatchObject({
      message: "Can't use “Plain.xlsx”: it has no Company and Title columns",
    });
  });

  it("opens a Google Sheets export with labels, colours and settings", async () => {
    const { backend } = excelTracker(
      { tables: { main: [] }, today: "2026-03-15" },
      { tidyOnLoad: true },
      fixtureXlsx("google-export"),
    );
    const { schema, rows } = await backend.load();
    expect(rows.map((r) => r.company)).toEqual(["Initech", "Globex"]);
    expect(schema.categories[0]).toMatchObject({
      name: "Offer",
      color: "#B6D7A8",
    });
    expect(schema.settings?.defaultStatus).toBe("Saved");
  });
});
