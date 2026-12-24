/**
 * The Excel-file provider (PRD §4.3, §5, §6): create writes the new tracker
 * into the file the page picked; build reaches the file through the registry
 * on every use; a forgotten file is reported as moved.
 */
import { describe, expect, it } from "vitest";
import type { BackendConfig } from "@/backends/types";
import { readWorkbook } from "./workbook";
import { excelFileProvider, type ExcelFileRegistry } from "./provider";
import type { ExcelFile } from "./file";

/** The in-memory registry: a Map of picked files. */
function registryOf(
  entries: [string, ExcelFile][] = [],
): ExcelFileRegistry & { files: Map<string, ExcelFile> } {
  const files = new Map(entries);
  return {
    files,
    get: async (id) => files.get(id),
    remove: async (id) => void files.delete(id),
  };
}

function fakeFile(
  name: string,
  bytes = new Uint8Array(),
): ExcelFile & {
  bytes: Uint8Array<ArrayBuffer>;
  writes: number;
} {
  const file = {
    name,
    bytes,
    writes: 0,
    async read() {
      return file.bytes;
    },
    async write(data: Uint8Array<ArrayBuffer>) {
      file.writes++;
      file.bytes = data;
    },
  };
  return file;
}

/** A file holding a freshly created tracker workbook. */
async function createdFile(name: string): Promise<
  ExcelFile & {
    bytes: Uint8Array;
  }
> {
  const file = fakeFile(name);
  const registry = registryOf([["id1", file]]);
  await excelFileProvider(registry).create({
    title: "T",
    statusMode: "single",
    fileId: "id1",
  });
  return file;
}

function lockedFile(name: string): ExcelFile {
  return {
    name,
    read: async () => new Uint8Array(),
    async write() {
      const e = new Error("locked by Excel");
      e.name = "NoModificationAllowedError";
      throw e;
    },
  };
}

describe("excelFileProvider", () => {
  it("creates the new tracker in the picked file (PRD §4.3)", async () => {
    const file = fakeFile("Job tracker 2026.xlsx");
    const registry = registryOf([["id1", file]]);
    const provider = excelFileProvider(registry);
    const config: BackendConfig = await provider.create({
      title: "Job tracker 2026",
      statusMode: "single",
      fileId: "id1",
    });
    expect(config).toEqual({
      type: "excel-file",
      id: "id1",
      name: "Job tracker 2026.xlsx",
    });
    expect(file.writes).toBe(1);
    // PRD §9: the created file has the four tabs, the seed and the formatting.
    const { doc, tabs } = await readWorkbook(file.bytes);
    expect(tabs.statuses).toBeDefined();
    expect(tabs.settings).toBeDefined();
    expect(tabs.categories).toBeDefined();
    expect(doc.tables.main[0]).toContain("Company");
    expect(doc.tables.statuses.length).toBeGreaterThan(1);
  });

  it("refuses create without a picked file", async () => {
    const provider = excelFileProvider(registryOf());
    await expect(
      provider.create({ title: "T", statusMode: "single" }),
    ).rejects.toMatchObject({ code: "BadRequest" });
  });

  it("refuses create when the picked file is gone", async () => {
    const provider = excelFileProvider(registryOf());
    await expect(
      provider.create({ title: "T", statusMode: "single", fileId: "id1" }),
    ).rejects.toMatchObject({ code: "NotConfigured" });
  });

  it("reports a refused create with the file-problem message", async () => {
    const registry = registryOf([["id1", lockedFile("Locked.xlsx")]]);
    const provider = excelFileProvider(registry);
    await expect(
      provider.create({ title: "T", statusMode: "single", fileId: "id1" }),
    ).rejects.toMatchObject({
      code: "ReadOnly",
      message: `Can't use "Locked.xlsx": another program is using it.`,
    });
  });

  it("reads the tracker through the registry on every use", async () => {
    const file = await createdFile("Job tracker.xlsx");
    const registry = registryOf([["id1", file]]);
    const backend = excelFileProvider(registry).build({
      type: "excel-file",
      id: "id1",
      name: "Job tracker.xlsx",
    });
    const loaded = await backend.load();
    expect(loaded.schema.columns.Company).toBeDefined();
    // The registry entry can go away under the backend (PRD §7.2).
    registry.files.delete("id1");
    await expect(backend.load()).rejects.toMatchObject({
      code: "NotFound",
      message: `Can't use "Job tracker.xlsx": it was moved, renamed or deleted.`,
    });
  });

  it("previews a registered file", async () => {
    const file = await createdFile("Job tracker.xlsx");
    const provider = excelFileProvider(registryOf([["id1", file]]));
    const preview = await provider.inspect("id1");
    expect(preview.isTracker).toBe(true);
    expect(preview.canEdit).toBe(true);
  });

  it("forgets a file on disconnect; the file itself is not changed (PRD §6)", async () => {
    const file = fakeFile("Job tracker.xlsx");
    const registry = registryOf([["id1", file]]);
    const provider = excelFileProvider(registry);
    await provider.forget?.("id1");
    expect(registry.files.has("id1")).toBe(false);
    expect(file.writes).toBe(0);
  });

  it("knows whether the picked file is on this computer (PRD §7.3)", async () => {
    const registry = registryOf([["id1", fakeFile("Job tracker.xlsx")]]);
    const provider = excelFileProvider(registry);
    expect(await provider.hasFile?.("id1")).toBe(true);
    expect(await provider.hasFile?.("gone")).toBe(false);
  });
});
