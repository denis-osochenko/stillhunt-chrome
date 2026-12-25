import { describe, expect, it } from "vitest";
import { FakeFileHandle } from "@@/test/fakes/excel/file-handle";
import { readTables } from "@@/test/helpers/excel-tracker";
import { memoryHandles } from "@@/test/helpers/file-handle";
import { rawBook } from "@@/test/helpers/workbook";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { excelProvider } from "./provider";

const setup = (bytes?: Uint8Array) => {
  const handle = new FakeFileHandle("Job tracker.xlsx", bytes);
  const handles = memoryHandles({ f1: handle });
  return { handle, handles, provider: excelProvider(handles) };
};

describe("provider", () => {
  it.each(["single", "history"] as const)(
    "creates a %s tracker that needs no tidying",
    async (statusMode) => {
      const { handle, provider } = setup();
      const config = await provider.create({
        title: "Job tracker",
        statusMode,
        fileId: "f1",
      });
      expect(config).toEqual({
        type: "excel",
        id: "f1",
        name: "Job tracker.xlsx",
      });
      const { schema, rows } = await provider.build(config).load();
      expect(handle.writes).toBe(1);
      expect(rows).toEqual([]);
      expect(schema.statusMode).toBe(statusMode);
      expect((await readTables(handle.bytes)).main).toEqual([
        [...STANDARD_COLUMNS],
      ]);
      const backend = provider.build(config);
      await backend.ensureSchema();
      await backend.ensureFormatting();
      expect(handle.writes).toBe(1);
    },
  );

  it("turns another file into a tracker without losing what it holds", async () => {
    const { handle, provider } = setup(
      rawBook({
        sheets: [
          {
            name: "Apps",
            rows: [
              ["Company", "Stage"],
              ["Acme", "x"],
            ],
          },
        ],
      }),
    );
    const backend = provider.build({ type: "excel", id: "f1" });
    await backend.ensureSchema();
    await backend.ensureFormatting();
    const { rows, schema } = await backend.load();
    expect(rows).toEqual([
      expect.objectContaining({ company: "Acme", extra: { Stage: "x" } }),
    ]);
    expect(Object.keys(schema.columns)).toHaveLength(STANDARD_COLUMNS.length);
    expect(schema.labels.length).toBeGreaterThan(0);
    expect(handle.writes).toBe(2);
  });

  it("fills an empty workbook", async () => {
    const { provider } = setup(rawBook({ sheets: [{ name: "Sheet1" }] }));
    expect(await provider.inspect("f1")).toMatchObject({ isTracker: false });
    const backend = provider.build({ type: "excel", id: "f1" });
    await backend.ensureSchema();
    await backend.insertRow({ company: "Acme", title: "Dev" });
    expect((await backend.load()).rows).toHaveLength(1);
  });

  it("forgets other files", async () => {
    const { handles, provider } = setup();
    await handles.put("old", new FakeFileHandle("Old.xlsx"));
    await provider.release?.("f1");
    expect([...handles.map.keys()]).toEqual(["f1"]);
    await provider.release?.(null);
    expect(handles.map.size).toBe(0);
  });
});
