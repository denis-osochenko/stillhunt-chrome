import { describe, expect, it } from "vitest";
import { FakeFile, fakeHandles } from "@@/test/fakes/excel/file";
import { workbookBytes } from "@@/test/fakes/excel/workbook";
import { excelProvider } from "./provider";

describe("excelProvider", () => {
  it("creates a tracker in the picked file and names it after the file", async () => {
    const file = new FakeFile(new Uint8Array(), "Job tracker 2026-12.xlsx");
    const provider = excelProvider(fakeHandles({ a: file }));
    expect(provider.direct).toBe(true);
    const config = await provider.create({
      title: "ignored",
      statusMode: "history",
      id: "a",
    });
    expect(config).toEqual({
      type: "excel",
      id: "a",
      name: "Job tracker 2026-12.xlsx",
    });
    const { schema, rows } = await provider.build(config).load();
    expect(schema.statusMode).toBe("history");
    expect(rows).toEqual([]);
    expect(file.writes).toBe(1);
  });

  it("creates nothing without a file or without access", async () => {
    const file = new FakeFile(new Uint8Array());
    file.permission = "prompt";
    const provider = excelProvider(fakeHandles({ a: file }));
    const create = (id?: string) =>
      provider.create({
        title: "t",
        statusMode: "single",
        ...(id === undefined ? {} : { id }),
      });
    await expect(create()).rejects.toMatchObject({ code: "NotConfigured" });
    await expect(create("a")).rejects.toMatchObject({ code: "FileAccess" });
    expect(file.writes).toBe(0);
  });

  it("tells what opening a file would add, before Chrome lets it be changed", async () => {
    const file = new FakeFile(
      await workbookBytes({
        sheets: [
          {
            title: "Jobs",
            rows: [
              ["Company", "Role", "Status"],
              ["Acme", "Dev", "Saved"],
              ["", "", ""],
              ["Globex", "Dev", "Saved"],
            ],
          },
          { title: "settings" },
        ],
      }),
    );
    file.permission = "prompt";
    const before = file.bytes;
    expect(
      await excelProvider(fakeHandles({ a: file })).inspect("a"),
    ).toMatchObject({
      tab: "Jobs",
      isTracker: false,
      missingTabs: ["Statuses", "Categories"],
      dataRows: 2,
      canEdit: true,
    });
    expect(file.bytes).toBe(before);
  });

  it("files a reference under another ID and forgets the others", async () => {
    const file = new FakeFile(new Uint8Array());
    const handles = fakeHandles({ a: file, b: file, c: file });
    const provider = excelProvider(handles);
    await provider.promote?.("a", "d");
    await provider.keepOnly?.("d");
    expect([...handles.files.keys()]).toEqual(["d"]);
    await provider.keepOnly?.(null);
    expect(handles.files.size).toBe(0);
  });
});
