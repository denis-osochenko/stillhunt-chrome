import { describe, expect, it } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { createFakeFile } from "@@/test/fakes/fake-file";
import { tablesOf } from "@@/test/helpers/excel-files";
import { partNames, row, s, xlsx } from "@@/test/helpers/xlsx-parts";
import { excelProvider } from "./provider";

const providerFor = (file = createFakeFile()) => ({
  file,
  provider: excelProvider(async (id) => (id === "file-1" ? file : null)),
});

const sheetOf = (...header: string[]) => ({
  name: "Jobs",
  body: `<sheetData>${row(1, ...header.map((h, i) => s(`${"ABC"[i]}1`, h)))}${row(2, s("A2", "Acme"), s("B2", "Engineer"))}</sheetData>`,
});

describe("excelProvider", () => {
  it("creates a tracker in the picked file, ready to load", async () => {
    const { file, provider } = providerFor();
    const config = await provider.create({
      title: "ignored",
      statusMode: "history",
      fileId: "file-1",
    });
    expect(config).toEqual({ type: "excel", id: "file-1", name: "Jobs.xlsx" });
    const tables = await tablesOf(file.bytes());
    expect(tables.main[0]).toEqual([...STANDARD_COLUMNS]);
    expect(tables.statuses?.length).toBeGreaterThan(1);
    expect(tables.categories?.[1]?.[1]).toMatch(/^(#[0-9A-F]{6})?$/);
    expect(tables.settings).toContainEqual(["Status mode", "History"]);
    expect(partNames(file.bytes())).toContain("xl/styles.xml");
    const writes = file.writes;
    const { rows } = await provider.build(config).load();
    expect(rows).toEqual([]);
    // Nothing was out of place.
    expect(file.writes).toBe(writes);
  });

  it("previews a picked file without writing it", async () => {
    const file = createFakeFile(
      await xlsx({ sheets: [sheetOf("Company", "Title")] }),
    );
    const { provider } = providerFor(file);
    expect(await provider.inspect("file-1")).toMatchObject({
      tab: "Jobs",
      isTracker: true,
      missingTabs: ["Statuses", "Categories", "Settings"],
      dataRows: 1,
      canEdit: true,
    });
    expect(file.writes).toBe(0);
  });

  it.each<[string, Promise<Uint8Array> | Uint8Array, string]>([
    [
      "a password",
      new Uint8Array([
        0xd0,
        0xcf,
        0x11,
        0xe0,
        ...new Uint8Array(
          new Uint16Array([..."EncryptedPackage"].map((c) => c.charCodeAt(0)))
            .buffer,
        ),
      ]),
      `“Jobs.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
    ],
    [
      "not an Excel file",
      new TextEncoder().encode("Company,Title"),
      `“Jobs.xlsx” isn't an Excel file ${PRODUCT_NAME} can read. In Excel, save it as .xlsx and try again.`,
    ],
    [
      "content that can't be kept",
      xlsx({
        sheets: [sheetOf("Company", "Title")],
        parts: { "xl/vbaProject.bin": "x" },
      }),
      `“Jobs.xlsx” contains macros, which ${PRODUCT_NAME} can't keep safely. Pick another file, or create a new tracker.`,
    ],
  ])("refuses a file with %s", async (_, bytes, message) => {
    const { provider } = providerFor(createFakeFile(await bytes));
    await expect(provider.inspect("file-1")).rejects.toMatchObject({
      code: "FileProblem",
      message,
    });
  });

  it("asks to pick again when the picked file is unknown", async () => {
    const { provider } = providerFor();
    await expect(provider.inspect("other")).rejects.toMatchObject({
      code: "NoFile",
    });
  });

  it("names a file it cannot create", async () => {
    const file = createFakeFile();
    file.failing.write = "NoModificationAllowedError";
    const { provider } = providerFor(file);
    await expect(
      provider.create({ title: "", statusMode: "single", fileId: "file-1" }),
    ).rejects.toMatchObject({
      code: "FileProblem",
      message: "Can't use “Jobs.xlsx”: another program is using it.",
    });
  });
});
