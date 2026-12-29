import { afterEach, describe, expect, it, vi } from "vitest";
import { TrackerError } from "@/errors";
import { categoriesTable, SEED_CATEGORIES } from "@/tracker/categories";
import { localDateToSerial } from "@/tracker/dates";
import { SEED_LABELS } from "@/tracker/labels";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import type { Cell, TrackerTables } from "@/tracker/parse";
import type { BackendProvider, TrackerBackend } from "../types";
import {
  cellAt,
  dateAt,
  ref,
  settingAt,
} from "@@/test/contracts/backend/harness";
import { REL_NS } from "@@/test/helpers/xlsx";
import { must } from "@@/test/helpers/must";
import { FakeFile } from "@@/test/fakes/excel/file";
import {
  dropdownsAsExcelSaves,
  readTables,
  seedWorkbook,
} from "@@/test/fakes/excel/tracker";
import { findTabs } from "./document";
import { Workbook } from "./ooxml/workbook";
import {
  attr,
  child,
  childrenOf,
  make,
  serializeXml,
  setAttr,
  setText,
  textOf,
} from "./ooxml/xml";
import { excelProvider } from "./provider";

const TODAY = "2026-03-15";
const HEADER = [
  "Company",
  "Title",
  "Status",
  "Added on",
  "Updated on",
  "Notes",
  "Rate",
];

afterEach(() => vi.restoreAllMocks());

const tables = (rows: Cell[][]): TrackerTables => ({
  main: [HEADER, ...rows],
  statuses: statusesTable(SEED_LABELS),
  categories: categoriesTable(SEED_CATEGORIES),
  settings: settingsTable({ statusMode: "single" }),
});

const GLOBEX = ["Globex", "Designer", "Saved", "", 46083, "", 40];
const ACME = ["Acme", "Engineer", "Applied", 46082, 46082, "n1", 50];

interface Kit {
  disk: FakeFile;
  provider: BackendProvider;
  backend: TrackerBackend;
  stored: () => Promise<TrackerTables>;
}

/** A file that is in order already, so that a load writes nothing. */
async function kit(
  rows: Cell[][] = [GLOBEX, ACME],
  prepare: (wb: Workbook) => void = () => {},
): Promise<Kit> {
  const wb = seedWorkbook({ tables: tables(rows) });
  prepare(wb);
  const disk = new FakeFile(await wb.save());
  const provider = excelProvider({
    handle: async (id) => (id === "f1" ? disk : null),
    today: () => TODAY,
  });
  const backend = provider.build({ type: "excel", id: "f1", name: disk.name });
  await backend.ensureFormatting();
  disk.writes = 0;
  return { disk, provider, backend, stored: () => readTables(disk.bytes) };
}

/** Another program changes the tracker tab and saves. */
async function edited(
  disk: FakeFile,
  change: (wb: Workbook) => void,
): Promise<Uint8Array> {
  const wb = await Workbook.open(disk.bytes);
  change(wb);
  return wb.save();
}

async function errorOf(p: Promise<unknown>): Promise<TrackerError> {
  const e: unknown = await p.then(
    () => null,
    (x: unknown) => x,
  );
  expect(e).toBeInstanceOf(TrackerError);
  return e as TrackerError;
}

describe("load", () => {
  it("writes nothing when everything is in place, and tells the file's stamp", async () => {
    const { disk, backend } = await kit();
    const { rows, fileStamp } = await backend.load();
    expect(rows.map((r) => r.company)).toEqual(["Globex", "Acme"]);
    expect(fileStamp).toBe(`2:${disk.bytes.length}`);
    expect(disk.writes).toBe(0);
  });

  it("tidies with one write, after which the file stays as it is", async () => {
    const { disk, backend, stored } = await kit();
    disk.change(
      await edited(disk, (wb) => {
        const { main, statuses } = findTabs(wb);
        main.set(2, 2, "Rejected"); // below Applied from now on
        statuses?.set(2, 0, "Hired");
      }),
    );
    const { rows, fileStamp } = await backend.load();
    expect(rows.map((r) => r.company)).toEqual(["Acme", "Globex"]);
    expect(disk.writes).toBe(1);
    expect(fileStamp).toBe(`4:${disk.bytes.length}`);
    expect(cellAt(await stored(), 3, "Company")).toBe("Globex");
    expect(await backend.load()).toEqual({
      ...(await backend.load()),
      fileStamp,
    });
    expect(disk.writes).toBe(1);
  });

  it("does not read an unchanged file twice", async () => {
    const { backend } = await kit();
    await backend.load();
    const open = vi.spyOn(Workbook, "open");
    await backend.load();
    expect(open).not.toHaveBeenCalled();
  });

  it("reads and writes only through Chrome's access", async () => {
    const { disk, backend } = await kit();
    disk.permission = "prompt";
    expect((await errorOf(backend.load())).code).toBe("FileAccess");
    disk.permission = "granted";
    expect((await backend.load()).rows).toHaveLength(2);
  });

  it("a read-only backend never writes", async () => {
    const { disk, provider } = await kit();
    disk.change(
      await edited(disk, (wb) => findTabs(wb).main.set(2, 2, "Rejected")),
    );
    const backend = provider.build(
      { type: "excel", id: "f1" },
      { readOnly: true },
    );
    expect((await backend.load()).rows[0]?.company).toBe("Globex");
    expect(disk.writes).toBe(0);
  });

  it("a file that cannot be tidied is a problem, not a shown copy", async () => {
    const { disk, backend } = await kit();
    disk.change(
      await edited(disk, (wb) => findTabs(wb).main.set(2, 2, "Rejected")),
    );
    disk.fail.open = "NoModificationAllowedError";
    expect((await errorOf(backend.load())).problem).toEqual({ kind: "busy" });
  });

  it("shows numbers and dates of the user's columns as Excel does", async () => {
    const { backend } = await kit([GLOBEX, ACME], (wb) => {
      const { main } = findTabs(wb);
      main.set(2, 6, 1234.5, { numberFormat: "#,##0.00" });
      main.set(3, 6, 46083, { numberFormat: "d mmm yyyy" });
    });
    const { rows } = await backend.load();
    expect(rows.map((r) => r.extra.Rate)).toEqual(["1,234.50", "2 Mar 2026"]);
    expect(rows[0]?.typed).toEqual(["Rate"]);
  });
});

it("a dropdown Excel saved in extLst follows new labels, and goes in history mode", async () => {
  const { disk, backend } = await kit();
  disk.change(
    await edited(disk, (wb) => wb.sheets.forEach(dropdownsAsExcelSaves)),
  );
  const trackerXml = async () => {
    const { main } = findTabs(await Workbook.open(disk.bytes));
    return serializeXml({ before: "", root: main.peek(), after: "" });
  };
  expect(await trackerXml()).toContain("<x14:dataValidation ");
  await backend.load();
  expect(disk.writes).toBe(0);
  await backend.addLabels([{ label: "Ghosted", category: "Closed" }]);
  await backend.load();
  const last = must((await readTables(disk.bytes)).statuses).length;
  expect(await trackerXml()).toContain(`Statuses!$A$2:$A$${last}<`);
  expect(await trackerXml()).not.toContain("x14:dataValidation");
  await backend.setStatusMode("history");
  await backend.load();
  expect(await trackerXml()).not.toContain("dataValidation");
});

describe("the filter of the tracker tab", () => {
  const filterOf = async (disk: FakeFile) => {
    const { main } = findTabs(await Workbook.open(disk.bytes));
    const filter = child(main.peek(), "autoFilter");
    return filter && attr(filter, "ref");
  };
  const setFilter = (ref: string) => (wb: Workbook) =>
    setAttr(findTabs(wb).main.section("autoFilter"), "ref", ref);

  it("of a new tracker grows with every job", async () => {
    const disk = new FakeFile();
    const provider = excelProvider({ handle: async () => disk });
    const backend = provider.build(
      await provider.create({ title: "", statusMode: "history", id: "f1" }),
    );
    expect(await filterOf(disk)).toBe("A1:H1");
    for (const [i, company] of ["A", "B", "C"].entries()) {
      await backend.insertRow({ company, title: "Engineer" });
      expect(await filterOf(disk)).toBe(`A1:H${i + 2}`);
    }
  });

  it("added to a file that has jobs covers them", async () => {
    const { disk } = await kit();
    expect(await filterOf(disk)).toBe("A1:G3");
  });

  it.each(["A1:G1", "A1:G2"])(
    "that stops at %s is stretched by a load, once",
    async (ref) => {
      const { disk, backend } = await kit();
      disk.change(
        await edited(disk, (wb) => {
          setFilter(ref)(wb);
          const names = make(wb.parts.change(wb.path).root, "definedNames");
          const name = make(names, "definedName", {
            name: "_xlnm._FilterDatabase",
            localSheetId: "0",
            hidden: "1",
          });
          setText(name, `Tracker!$A$1:$G$${ref.slice(-1)}`);
          names.children.push(name);
          wb.parts.xml(wb.path).root.children.push(names);
        }),
      );
      await backend.load();
      expect(await filterOf(disk)).toBe("A1:G3");
      const wb = await Workbook.open(disk.bytes);
      expect(serializeXml(wb.parts.xml(wb.path))).toContain(
        ">Tracker!$A$1:$G$3<",
      );
      await backend.load();
      expect(disk.writes).toBe(1);
    },
  );

  it("the user turned off, or stretched further, is left alone", async () => {
    const { disk, backend } = await kit();
    disk.change(await edited(disk, setFilter("A1:G99")));
    await backend.load();
    expect(await filterOf(disk)).toBe("A1:G99");
    disk.change(
      await edited(disk, (wb) => {
        const root = findTabs(wb).main.root();
        root.children = root.children.filter(
          (el) => el !== child(root, "autoFilter"),
        );
      }),
    );
    await backend.load();
    expect(await filterOf(disk)).toBeUndefined();
    expect(disk.writes).toBe(0);
  });
});

describe("a change", () => {
  it("is one replacement of the file, with dates as formatted numbers", async () => {
    const { disk, backend, stored } = await kit();
    const at = await backend.insertRow({
      company: "Umbrella",
      title: "Researcher",
      status: "Applied",
    });
    expect(disk.writes).toBe(1);
    expect(at.rowNumber).toBe(3);
    const t = await stored();
    expect(cellAt(t, 3, "Company")).toBe("Umbrella");
    expect(t.main[2]?.[3]).toBe(localDateToSerial(TODAY));
    const { main } = findTabs(await Workbook.open(disk.bytes));
    expect(main.formatOf(3, 3)).toBe("yyyy-mm-dd");
  });

  it("keeps the date format the user chose", async () => {
    const { disk, backend } = await kit([GLOBEX, ACME], (wb) =>
      findTabs(wb).main.setStyle(2, 4, { numberFormat: "dd/mm/yyyy" }),
    );
    await backend.setStatus(ref("Globex", "Designer", 2), "Offer", ["Saved"]);
    const { main } = findTabs(await Workbook.open(disk.bytes));
    expect(main.formatOf(2, 4)).toBe("dd/mm/yyyy");
  });

  it("starts again when the file changes underneath, and keeps both changes", async () => {
    const { disk, backend, stored } = await kit();
    const theirs = await edited(disk, (wb) =>
      findTabs(wb).main.set(3, 5, "from Excel"),
    );
    disk.meanwhile = () => disk.change(theirs);
    await backend.setStatus(ref("Globex", "Designer", 2), "Offer", ["Saved"]);
    const t = await stored();
    expect(cellAt(t, 2, "Status")).toBe("Offer");
    expect(cellAt(t, 3, "Notes")).toBe("from Excel");
    expect(disk.writes).toBe(1);
  });

  it("gives up after three tries when the file keeps changing", async () => {
    const { disk, backend } = await kit();
    const real = disk.createWritable.bind(disk);
    let n = 0;
    const versions = await Promise.all(
      ["a", "b", "c", "d"].map((note) =>
        edited(disk, (wb) => findTabs(wb).main.set(3, 5, note)),
      ),
    );
    vi.spyOn(disk, "createWritable").mockImplementation(async () => {
      disk.change(versions[n++] ?? new Uint8Array());
      return real();
    });
    const e = await errorOf(
      backend.setStatus(ref("Globex", "Designer", 2), "Offer", ["Saved"]),
    );
    expect(e.problem).toEqual({ kind: "busy" });
    expect(n).toBe(3);
    expect(disk.writes).toBe(0);
  });

  it("meets a change of the same cell as a conflict", async () => {
    const { disk, backend } = await kit();
    disk.change(
      await edited(disk, (wb) => findTabs(wb).main.set(2, 2, "Offer")),
    );
    const e = await errorOf(
      backend.setStatus(ref("Globex", "Designer", 2), "Applied", ["Saved"]),
    );
    expect(e.code).toBe("Conflict");
    expect(e.current).toEqual({ Status: "Offer" });
    expect(disk.writes).toBe(0);
  });

  it("counts as saved when the file was replaced although closing failed", async () => {
    const { disk, backend, stored } = await kit();
    disk.fail.close = "AbortError";
    disk.closeReplaces = true;
    const done = await backend.setStatus(
      ref("Globex", "Designer", 2),
      "Offer",
      ["Saved"],
    );
    expect(done.transition.changed).toBe(true);
    expect(cellAt(await stored(), 2, "Status")).toBe("Offer");
  });

  it("leaves the file as it was when it cannot be written", async () => {
    const { disk, backend } = await kit();
    const before = disk.bytes;
    disk.fail.close = "AbortError";
    const e = await errorOf(
      backend.setStatus(ref("Globex", "Designer", 2), "Offer", ["Saved"]),
    );
    expect(e.problem).toEqual({ kind: "unwritable" });
    expect(disk.bytes).toBe(before);
  });

  it("runs after the one before it, from any page", async () => {
    const { provider, stored } = await kit();
    const config = { type: "excel", id: "f1" } as const;
    const [a, b] = [provider.build(config), provider.build(config)];
    await Promise.all([
      a.setStatus(ref("Globex", "Designer", 2), "Offer", ["Saved"]),
      b.updateCells(ref("Acme", "Engineer", 3), { Notes: "both" }, {}),
      a.load(),
    ]);
    const t = await stored();
    expect(cellAt(t, 2, "Status")).toBe("Offer");
    expect(cellAt(t, 3, "Notes")).toBe("both");
  });

  it("a failed one does not stop the next", async () => {
    const { backend } = await kit();
    const [failed, saved] = await Promise.allSettled([
      backend.setStatus(ref("Nobody", "None", 9), "Offer", []),
      backend.updateCells(ref("Acme", "Engineer", 3), { Notes: "ok" }, {}),
    ]);
    expect([failed.status, saved.status]).toEqual(["rejected", "fulfilled"]);
  });

  it("a cell that is not text is refused in the words of a file", async () => {
    const { backend } = await kit();
    const e = await errorOf(
      backend.updateCells(ref("Acme", "Engineer", 3), { Rate: "9" }, {}),
    );
    expect(e.code).toBe("TypedCell");
    expect(e.message).toBe(
      "This cell holds a number or a date in the file. Edit it there.",
    );
  });

  it("a new Link takes the cell's hyperlink along", async () => {
    const { disk, backend } = await kit([], (wb) => {
      const { main } = findTabs(wb);
      setAttr(main.root(), "xmlns:r", REL_NS);
      main.set(1, 7, "Link");
      ["Acme", "Engineer"].forEach((v, c) => main.set(2, c, v));
      main.set(2, 7, "https://old.test/");
      const root = main.section("hyperlinks");
      const id = wb.parts.relate(
        main.path,
        "hyperlink",
        "https://old.test/",
        true,
      );
      root.children.push(make(root, "hyperlink", { ref: "H2", "r:id": id }));
    });
    const row = must((await backend.load()).rows[0]);
    await backend.updateCells(
      row.ref,
      { Link: "https://new.test/" },
      { Link: "https://old.test/" },
    );
    const wb = await Workbook.open(disk.bytes);
    const { main } = findTabs(wb);
    const [link] = childrenOf(main.section("hyperlinks"), "hyperlink");
    const rels = serializeXml(
      wb.parts.xml(main.path.replace(/([^/]*)$/, "_rels/$1.rels")),
    );
    const id = attr(must(link), "r:id") ?? "none";
    expect(/Target="[^"]*"/.exec(rels.split(`Id="${id}"`)[1] ?? "")?.[0]).toBe(
      'Target="https://new.test/"',
    );
  });

  it("rows below the jobs stay below them", async () => {
    const { backend, stored } = await kit([
      GLOBEX,
      ACME,
      [],
      ["", "", "", "", "", "two jobs", ""],
    ]);
    await backend.insertRow({ company: "New", title: "Job", status: "Offer" });
    const t = await stored();
    expect(cellAt(t, 6, "Notes")).toBe("two jobs");
    expect(cellAt(t, 2, "Company")).toBe("New");
  });
});

describe("a total row with its label under Company", () => {
  const withTotal = () =>
    kit([GLOBEX, ACME, ["Total", "", "", "", "", "", ""]], (wb) => {
      const { main } = findTabs(wb);
      const cell = child(must(main.rowElements().get(4)), "c");
      const f = make(must(cell), "f");
      setText(f, "SUM(G2:G3)");
      const total = make(must(cell), "c", { r: "G4" });
      total.children.push(f);
      const row = must(main.rowElements().get(4));
      row.children = [
        ...childrenOf(row, "c").filter((c) => attr(c, "r") !== "G4"),
        total,
      ];
    });
  const sumOf = async (disk: FakeFile, row: number) => {
    const wb = await Workbook.open(disk.bytes);
    const el = must(findTabs(wb).main.rowElements().get(row));
    const cell = childrenOf(el, "c").find((c) => attr(c, "r") === `G${row}`);
    return textOf(must(child(must(cell), "f")));
  };

  it("stays below the jobs, and its sum grows with them", async () => {
    const { disk, backend, stored } = await withTotal();
    await backend.load();
    await backend.insertRow({ company: "New", title: "Job", status: "Offer" });
    expect(cellAt(await stored(), 5, "Company")).toBe("Total");
    expect(await sumOf(disk, 5)).toBe("SUM(G2:G4)");
  });

  it("a status for it is refused with the file as it was", async () => {
    const { disk, backend } = await withTotal();
    const before = disk.bytes;
    const row = must(
      (await backend.load()).rows.find((r) => r.company === "Total"),
    );
    const e = await errorOf(backend.setStatus(row.ref, "Offer", []));
    expect(e.problem?.kind).toBe("unkept");
    expect(disk.bytes).toEqual(before);
  });

  it("a half-filled last row that gets a status moves to its place", async () => {
    const { backend, stored } = await kit([
      GLOBEX,
      ACME,
      ["Late", "", "", "", "", "", ""],
    ]);
    const row = must(
      (await backend.load()).rows.find((r) => r.company === "Late"),
    );
    await backend.setStatus(row.ref, "Offer", []);
    const t = await stored();
    expect(cellAt(t, 2, "Company")).toBe("Late");
    expect(cellAt(t, 2, "Status")).toBe("Offer");
  });
});

describe("a file with content that cannot be kept", () => {
  it("is refused on a read and on a change, and never written", async () => {
    const { disk, backend, provider } = await kit();
    disk.change(
      await edited(disk, (wb) => {
        const root = findTabs(wb).main.section("mergeCells");
        root.children.push(make(root, "mergeCell", { ref: "A2:A3" }));
      }),
    );
    for (const p of [
      () => backend.load(),
      () => backend.insertRow({ company: "A", title: "B" }),
      () => provider.inspect("f1"),
    ])
      expect((await errorOf(p())).problem).toEqual({
        kind: "unkept",
        what: "merged cells across job rows",
      });
    expect(disk.writes).toBe(0);
  });
});

describe("create", () => {
  it.each(["single", "history"] as const)(
    "writes a finished %s tracker that a load leaves alone",
    async (statusMode) => {
      const disk = new FakeFile();
      const provider = excelProvider({ handle: async () => disk });
      const config = await provider.create({ title: "", statusMode, id: "f1" });
      expect(config).toEqual({ type: "excel", id: "f1", name: disk.name });
      expect(disk.writes).toBe(1);
      const { schema, rows } = await provider.build(config).load();
      expect(schema.statusMode).toBe(statusMode);
      expect(rows).toEqual([]);
      expect(disk.writes).toBe(1);
      const backend = provider.build(config);
      await backend.ensureSchema();
      await backend.ensureFormatting();
      expect(disk.writes).toBe(1);
      expect(settingAt(await readTables(disk.bytes), "Default status")).toBe(
        "Saved",
      );
    },
  );

  it("tried again after its answer was lost, keeps what was added since", async () => {
    const disk = new FakeFile();
    const provider = excelProvider({ handle: async () => disk });
    const create = () =>
      provider.create({ title: "", statusMode: "history", id: "f1" });
    const config = await create();
    await provider
      .build(config)
      .insertRow({ company: "Acme", title: "Engineer" });
    expect(await create()).toEqual(config);
    expect((await provider.build(config).load()).rows).toHaveLength(1);
  });

  it("never writes over a file that holds something else", async () => {
    const wb = Workbook.blank();
    wb.addSheet("Shopping").set(1, 0, "Milk");
    const bytes = await wb.save();
    const disk = new FakeFile(bytes);
    const provider = excelProvider({ handle: async () => disk });
    const e = await errorOf(
      provider.create({ title: "", statusMode: "history", id: "f1" }),
    );
    expect(e.problem).toEqual({ kind: "busy" });
    expect(disk.bytes).toEqual(bytes);
  });

  it("connects nothing when the file cannot be written", async () => {
    const disk = new FakeFile();
    disk.fail.open = "NotAllowedError";
    const provider = excelProvider({ handle: async () => disk });
    const e = await errorOf(
      provider.create({ title: "", statusMode: "single", id: "f1" }),
    );
    expect(e.problem).toEqual({ kind: "unwritable" });
    expect(disk.bytes).toHaveLength(0);
  });

  it("needs the picked file", async () => {
    const provider = excelProvider({ handle: async () => null });
    const e = await errorOf(
      provider.create({ title: "", statusMode: "single", id: "f1" }),
    );
    expect(e.code).toBe("FileElsewhere");
  });
});

describe("open", () => {
  it("previews without writing what would be added, then adds it", async () => {
    const wb = seedWorkbook({
      tables: {
        main: [
          ["Company", "Title"],
          ["Acme", "Engineer"],
        ],
      },
    });
    const disk = new FakeFile(await wb.save());
    const provider = excelProvider({
      handle: async () => disk,
      today: () => TODAY,
    });
    expect(await provider.inspect("f1")).toEqual({
      tab: "Tracker",
      isTracker: true,
      missingColumns: [
        "Link",
        "Status",
        "Added on",
        "Updated on",
        "Salary",
        "Notes",
      ],
      missingTabs: ["Statuses", "Categories", "Settings"],
      dataRows: 1,
      canEdit: true,
    });
    expect(disk.writes).toBe(0);
    const backend = provider.build({ type: "excel", id: "f1" });
    await backend.ensureSchema();
    await backend.ensureFormatting();
    const { rows } = await backend.load();
    expect(rows[0]?.company).toBe("Acme");
    // The columns and tabs, then the layout.
    expect(disk.writes).toBe(2);
    expect((await provider.inspect("f1")).missingTabs).toEqual([]);
  });

  it("previews a file that is no tracker", async () => {
    const wb = seedWorkbook({ tables: { main: [["Item"], ["Milk"]] } });
    const disk = new FakeFile(await wb.save());
    const provider = excelProvider({ handle: async () => disk });
    expect(await provider.inspect("f1")).toMatchObject({
      isTracker: false,
      dataRows: 1,
    });
  });

  it("needs only the access to read for the preview", async () => {
    const { disk, provider } = await kit();
    vi.spyOn(disk, "queryPermission").mockImplementation(
      async (d?: { mode: string }) =>
        d?.mode === "read" ? "granted" : "prompt",
    );
    expect((await provider.inspect("f1")).isTracker).toBe(true);
  });
});

it("dateAt sees the dates a change wrote", async () => {
  const { backend, stored } = await kit();
  const { ref: at } = await backend.setStatus(
    ref("Globex", "Designer", 2),
    "Offer",
    ["Saved"],
  );
  expect(dateAt(await stored(), at.rowNumber, "Updated on")).toBe(TODAY);
});
