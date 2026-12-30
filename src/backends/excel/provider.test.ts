import { describe, expect, it } from "vitest";
import { baseTables } from "@@/test/contracts/backend/harness";
import { FakeFile } from "@@/test/helpers/file-handle";
import { trackerXlsx } from "@@/test/helpers/excel-backend";
import { makeXlsx } from "@@/test/helpers/xlsx";
import { excelFileProvider } from "./provider";

const ID = "0b0c1a52-6f8b-4a55-8f1e-2f7a2f0f4f11";
const providerFor = (file: FakeFile) =>
  excelFileProvider(async (id) => (id === ID ? file : undefined));

describe("excelFileProvider", () => {
  it("creates the tracker in the chosen file", async () => {
    const file = new FakeFile("Jobs.xlsx");
    const provider = providerFor(file);
    const config = await provider.create({
      title: "ignored",
      statusMode: "history",
      fileId: ID,
    });
    expect(config).toEqual({ type: "excel-file", id: ID, name: "Jobs.xlsx" });
    const { schema, version } = await provider.build(config).load();
    expect(schema.statusMode).toBe("history");
    expect(version).toBe(await provider.build(config).version?.());
  });

  it("needs a chosen file", async () => {
    const provider = providerFor(new FakeFile());
    await expect(
      provider.create({ title: "t", statusMode: "single" }),
    ).rejects.toMatchObject({ code: "BadRequest" });
    expect(() => provider.build({ type: "excel-file", id: "" })).toThrow();
  });

  it("says when this computer never opened the file", async () => {
    const provider = providerFor(new FakeFile());
    await expect(
      provider.build({ type: "excel-file", id: "other" }).load(),
    ).rejects.toMatchObject({ code: "FileUnknown" });
  });

  it("describes a tracker and a file that is none, with read access only", async () => {
    const file = new FakeFile("a.xlsx", await trackerXlsx(baseTables()));
    file.permission.readwrite = "prompt";
    expect(await providerFor(file).inspect(ID)).toEqual({
      tab: "Tracker",
      isTracker: true,
      missingColumns: ["Link", "Salary"],
      missingTabs: [],
      dataRows: 3,
      canEdit: true,
    });
    file.set(
      await makeXlsx({
        tabs: [{ name: "Budget", rows: [["Item"], ["Rent"], ["Food"]] }],
      }),
    );
    expect(await providerFor(file).inspect(ID)).toMatchObject({
      tab: "Budget",
      isTracker: false,
      missingTabs: ["Statuses", "Categories", "Settings"],
      dataRows: 2,
    });
    expect(file.writes).toBe(0);
  });

  it("refuses a file it can't use and leaves it", async () => {
    const file = new FakeFile("a.xlsx", new TextEncoder().encode("text"));
    const before = file.bytes;
    await expect(providerFor(file).inspect(ID)).rejects.toMatchObject({
      code: "FileRefused",
    });
    expect(file.bytes).toBe(before);
  });
});
