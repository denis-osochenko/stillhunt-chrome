import { describe, expect, it } from "vitest";
import {
  decodeDoc,
  encodeDoc,
  fakeCodec,
  fakeFileHandle,
} from "@@/test/fakes/excel-file";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { TrackerError } from "@/errors";
import { xlsxCodec } from "./codec";
import { xlsxBytes } from "@@/test/helpers/xlsx";
import { ExcelBackend } from "./backend";
import { excelProvider, type FileHandleStore } from "./provider";

/** An in-memory stand-in for the browser's handle store. */
function handleStore(initial: Record<string, FileSystemFileHandle> = {}) {
  const map = new Map(Object.entries(initial));
  const store: FileHandleStore & { map: Map<string, FileSystemFileHandle> } = {
    map,
    async load(id) {
      return map.get(id) ?? null;
    },
    async delete(id) {
      map.delete(id);
    },
  };
  return store;
}

const TRACKER = encodeDoc({
  tables: {
    main: [
      [...STANDARD_COLUMNS],
      ["Acme", "Eng", "Applied", "2026-03-01", "2026-03-01", ""],
      ["", "", "", "", "", "blank row"],
    ],
    statuses: [
      ["Label", "Category"],
      ["Applied", "In progress"],
    ],
    settings: [
      ["Key", "Value"],
      ["Status mode", "Single"],
    ],
    categories: [
      ["Name", "Colour", "Meaning"],
      ["In progress", "", ""],
    ],
  },
  rules: [],
});

function setup(initial: Record<string, FileSystemFileHandle> = {}) {
  const handles = handleStore(initial);
  const provider = excelProvider({ handles, codec: fakeCodec() });
  return { handles, provider };
}

describe("excelProvider", () => {
  it("is the excel type", () => {
    expect(setup().provider.type).toBe("excel");
  });

  it("build needs an id, and builds an ExcelBackend without looking the handle up", () => {
    const { provider, handles } = setup();
    expect(() => provider.build({ type: "excel", id: "" })).toThrow(
      expect.objectContaining({ code: "NotConfigured" }) as Error,
    );
    const backend = provider.build({
      type: "excel",
      id: "gone",
      name: "x.xlsx",
    });
    expect(backend).toBeInstanceOf(ExcelBackend);
    expect(handles.map.size).toBe(0);
  });

  it("a handle that is missing fails the first use with FileMissing", async () => {
    const { provider } = setup();
    const backend = provider.build({ type: "excel", id: "gone" });
    await expect(backend.load()).rejects.toMatchObject({ code: "FileMissing" });
  });

  it("the handle is looked up at use, so one saved after build works", async () => {
    const { provider, handles } = setup();
    const backend = provider.build({ type: "excel", id: "later" });
    const handle = fakeFileHandle({ bytes: TRACKER, name: "Jobs.xlsx" });
    handles.map.set("later", handle);
    const { rows } = await backend.load();
    expect(rows.length).toBe(1);
  });

  it("a read-only build refuses writes with FileNotWritable", async () => {
    const handle = fakeFileHandle({ bytes: TRACKER });
    const { provider } = setup({ t1: handle });
    const backend = provider.build(
      { type: "excel", id: "t1" },
      { readOnly: true },
    );
    await expect(
      backend.insertRow({ company: "Initech", title: "QA" }),
    ).rejects.toMatchObject({ code: "FileNotWritable" });
    expect(handle.bytes).toEqual(TRACKER);
  });

  it("create is refused: an Excel tracker is made from a saved file", async () => {
    const err = await setup()
      .provider.create({ title: "x", statusMode: "single" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TrackerError);
    expect(err).toMatchObject({ code: "BadRequest" });
  });

  it("provision writes the seeded tracker into the saved file", async () => {
    const handle = fakeFileHandle({ bytes: new Uint8Array() });
    const { provider } = setup({ new1: handle });
    await provider.provision(
      { type: "excel", id: "new1", name: "Job tracker.xlsx" },
      { statusMode: "history" },
    );
    const doc = decodeDoc(handle.bytes);
    expect(doc.tables.main[0]).toEqual([...STANDARD_COLUMNS]);
    expect(doc.tables.settings.some((r) => r[1] === "History")).toBe(true);
    expect(doc.rules.some((r) => r.ours)).toBe(true);
  });

  it("provision with no access writes nothing (FileAccess)", async () => {
    const handle = fakeFileHandle({ permission: "prompt" });
    const { provider } = setup({ new1: handle });
    await expect(
      provider.provision(
        { type: "excel", id: "new1" },
        { statusMode: "single" },
      ),
    ).rejects.toMatchObject({ code: "FileAccess" });
    expect(handle.bytes.length).toBe(0);
  });

  it("inspect previews the file and reads without writing", async () => {
    const handle = fakeFileHandle({ bytes: TRACKER });
    const { provider } = setup({ t1: handle });
    const preview = await provider.inspect("t1");
    expect(preview).toEqual({
      tab: "Tracker",
      isTracker: true,
      missingColumns: [],
      missingTabs: [],
      dataRows: 2, // a row with only a note counts, as on Google
      canEdit: true,
    });
    expect(handle.bytes).toEqual(TRACKER);
  });

  it("inspect names the tab the tracker is on, whatever its name", async () => {
    const bytes = xlsxBytes([
      {
        name: "Sheet1",
        rows: [
          ["Company", "Title", "Status", "Added on", "Updated on"],
          ["Acme", "Eng", "Applied", null, null],
        ],
      },
    ]);
    const handles = handleStore({ s: fakeFileHandle({ bytes }) });
    const provider = excelProvider({ handles, codec: xlsxCodec });
    await expect(provider.inspect("s")).resolves.toMatchObject({
      tab: "Sheet1",
      isTracker: true,
    });
  });

  it("inspect reports a file without Company and Title as not a tracker", async () => {
    const bytes = encodeDoc({
      tables: {
        main: [
          ["Name", "Notes"],
          ["x", "y"],
        ],
        statuses: [],
        settings: [],
        categories: [],
      },
      rules: [],
    });
    const { provider } = setup({ other: fakeFileHandle({ bytes }) });
    await expect(provider.inspect("other")).resolves.toMatchObject({
      isTracker: false,
      missingColumns: expect.arrayContaining(["Company", "Title"]),
      missingTabs: ["Statuses", "Categories", "Settings"],
      dataRows: 1,
    });
  });

  it("canEdit is whether Chrome grants read and write access, and never prompts", async () => {
    const granted = fakeFileHandle();
    const prompt = fakeFileHandle({ permission: "prompt" });
    const { provider } = setup({ g: granted, p: prompt });
    await expect(provider.canEdit("g")).resolves.toBe(true);
    await expect(provider.canEdit("p")).resolves.toBe(false);
    expect(prompt.permission).toBe("prompt");
  });

  it("forget removes the handle from the store and leaves the file alone", async () => {
    const handle = fakeFileHandle({ bytes: TRACKER });
    const { provider, handles } = setup({ t1: handle });
    await provider.forget("t1");
    expect(handles.map.has("t1")).toBe(false);
    expect(handle.bytes).toEqual(TRACKER);
  });
});
