import { describe, expect, it } from "vitest";
import { FakeFile } from "@@/test/fakes/excel/fake-file";
import { FakeHandles } from "@@/test/fakes/excel/handle-store";
import { trackerBook } from "@@/test/fakes/excel/tracker-book";
import { checkXlsx } from "@@/test/helpers/check-xlsx";
import { must } from "@@/test/helpers/must";
import { excelProvider } from "./provider";

function setup(files: Record<string, FakeFile> = {}) {
  const handles = new FakeHandles(files);
  const provider = excelProvider({
    now: () => new Date("2026-12-22T10:00:00Z"),
    sleep: async () => undefined,
    handles,
  });
  const store = handles.map;
  return { provider, store };
}
const config = (id: string) => ({
  type: "excel" as const,
  id,
  name: "jobs.xlsx",
});

describe("excelProvider", () => {
  it("creates a tracker in the picked file and names it after the file", async () => {
    const file = new FakeFile(new Uint8Array(), "Renamed.xlsx");
    const { provider } = setup({ a: file });
    expect(
      await provider.create({
        title: "Typed",
        statusMode: "single",
        fileId: "a",
      }),
    ).toEqual({ type: "excel", id: "a", name: "Renamed.xlsx" });
    expect(checkXlsx(must(file.bytes))).toEqual([]);
    const { schema, rows } = await provider.build(config("a")).load();
    expect([schema.statusMode, rows]).toEqual(["single", []]);
    // Finished as created: the first read finds nothing to do.
    expect(file.saves).toBe(1);
  });

  it("refuses to create without a file, and in one that cannot be written", async () => {
    const file = new FakeFile(new Uint8Array()).fail("close", "AbortError");
    const { provider } = setup({ a: file });
    const opts = { title: "T", statusMode: "single" as const };
    await expect(provider.create(opts)).rejects.toMatchObject({
      code: "SchemaInvalid",
    });
    await expect(
      provider.create({ ...opts, fileId: "a" }),
    ).rejects.toMatchObject({ file: { reason: "locked" } });
  });

  it("says where a file is not, with its name, and watches it no further", async () => {
    const { provider } = setup();
    expect(await provider.changed("a")).toBe(true);
    await expect(provider.build(config("a")).load()).rejects.toMatchObject({
      code: "FileNotHere",
      message:
        "Your tracker is the Excel file “jobs.xlsx”. Open it on this computer.",
    });
    expect(await provider.changed("a")).toBe(false);
    expect(() => provider.build({ type: "excel", id: "" })).toThrow();
  });

  it("backends of one id share what the last read saw", async () => {
    const file = new FakeFile(trackerBook());
    const { provider } = setup({ a: file });
    await provider.build(config("a")).load();
    expect(await provider.changed("a")).toBe(false);
    file.change(trackerBook());
    expect(await provider.changed("a")).toBe(true);
    await provider.build(config("a")).load();
    expect(await provider.changed("a")).toBe(false);
    expect((await provider.inspect("a")).dataRows).toBe(4);
  });

  it("a new handle under the old id is used at once", async () => {
    const old = new FakeFile(null);
    const { provider, store } = setup({
      a: old,
      b: new FakeFile(trackerBook()),
    });
    await expect(provider.build(config("a")).load()).rejects.toThrow();
    await provider.inspect("b");
    await provider.rekey("b", "a");
    expect(await provider.changed("a")).toBe(true);
    expect((await provider.build(config("a")).load()).rows).toHaveLength(4);
    expect([...store.keys()]).toEqual(["a"]);
  });

  it("keepOnly forgets every other file", async () => {
    const { provider, store } = setup({
      a: new FakeFile(trackerBook()),
      b: new FakeFile(trackerBook()),
    });
    await provider.build(config("b")).load();
    await provider.keepOnly("a");
    expect([...store.keys()]).toEqual(["a"]);
    await expect(provider.build(config("b")).load()).rejects.toMatchObject({
      code: "FileNotHere",
    });
    await provider.keepOnly(null);
    expect(store.size).toBe(0);
  });
});
