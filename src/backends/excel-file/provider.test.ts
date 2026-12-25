import { describe, expect, it } from "vitest";
import type { BackendConfig } from "../types";
import { excelFileProvider } from "./provider";
import { FakeFileHandle } from "@@/test/fakes/excel/file-handle";
import { FakeExcelFiles } from "@@/test/fakes/excel/files";
import { sheetXml, miniXlsx } from "@@/test/helpers/workbook";

function setup(name?: string, bytes?: Uint8Array) {
  const files = new FakeExcelFiles();
  const file = new FakeFileHandle(name, bytes);
  files.pick("new", file);
  return { files, file, provider: excelFileProvider(files) };
}
const create = { title: "T", statusMode: "single" as const };
const excel = (id: string, name: string): BackendConfig => ({
  type: "excel-file",
  id,
  name,
});

describe("the Excel provider", () => {
  it("is a local storage that can always edit", async () => {
    const { provider } = setup();
    expect(provider.local).toBe(true);
    expect(await provider.canEdit?.("new")).toBe(true);
  });

  it("creates a tracker in the picked file, named after it", async () => {
    const { provider, file } = setup("Mine.xlsx");
    await expect(
      provider.create({ ...create, fileId: "new" }),
    ).resolves.toEqual(excel("new", "Mine.xlsx"));
    expect(file.writables.closed).toBe(1);
    const loaded = await provider.build(excel("new", "Mine.xlsx")).load();
    expect(loaded.rows).toEqual([]);
    expect(loaded.schema.columns.Company).toBeDefined();
  });

  it("refuses to create without a picked file", async () => {
    const { provider } = setup();
    await expect(provider.create(create)).rejects.toMatchObject({
      code: "BadRequest",
    });
    await expect(
      provider.create({ ...create, fileId: "gone" }),
    ).rejects.toMatchObject({ code: "FileNotHere" });
  });

  it("previews a tracker without asking for change access", async () => {
    const { provider, file } = setup();
    await provider.create({ ...create, fileId: "new" });
    file.permission = "granted";
    file.calls.length = 0;
    await expect(provider.inspect("new")).resolves.toMatchObject({
      isTracker: true,
      dataRows: 0,
      canEdit: true,
    });
    expect(file.calls).toContain("queryPermission:read");
    expect(file.calls).not.toContain("createWritable");
  });

  it("previews a workbook that is not a tracker yet", async () => {
    const bytes = miniXlsx({
      sheets: { List: sheetXml([["Company"], ["A"]]) },
    });
    const { provider } = setup("list.xlsx", bytes);
    await expect(provider.inspect("new")).resolves.toMatchObject({
      isTracker: false,
      dataRows: 1,
    });
  });

  it("refuses another file type by its name, unread", async () => {
    const { provider, file } = setup("tracker.csv");
    await expect(provider.inspect("new")).rejects.toMatchObject({
      code: "FileProblem",
      file: { reason: "not-readable" },
    });
    expect(file.calls).toEqual([]);
  });

  it("keeps the tracker's id for a file of the same name picked again", async () => {
    const { provider, files, file } = setup("Jobs.xlsx");
    const picked = excel("new", "whatever the page said");
    await expect(
      provider.adopt?.(picked, excel("old", "Jobs.xlsx"), true),
    ).resolves.toEqual(excel("old", "Jobs.xlsx"));
    expect([...files.handles]).toEqual([["old", file]]);
  });

  it.each([
    ["the tracker is fine", excel("old", "Jobs.xlsx"), false],
    ["the name differs", excel("old", "Other.xlsx"), true],
    [
      "the tracker is a Sheet",
      { type: "google-sheets", id: "old", name: "Jobs.xlsx" } as BackendConfig,
      true,
    ],
    ["there is no tracker", null, true],
  ])("gives a new id when %s", async (_, current, keepId) => {
    const { provider, files } = setup("Jobs.xlsx");
    await expect(
      provider.adopt?.(excel("new", "x"), current, keepId),
    ).resolves.toEqual(excel("new", "Jobs.xlsx"));
    expect([...files.handles.keys()]).toEqual(["new"]);
  });

  it("forgets every handle but the current Excel tracker's", async () => {
    const { provider, files } = setup();
    files.pick("other", new FakeFileHandle());
    await provider.release?.(excel("other", "x"));
    expect([...files.handles.keys()]).toEqual(["other"]);
    await provider.release?.({ type: "google-sheets", id: "other" });
    expect(files.handles.size).toBe(0);
  });
});
