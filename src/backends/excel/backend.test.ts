import { describe, expect, it } from "vitest";
import { runBackendContract } from "@@/test/contracts/backend/suite";
import type { ContractSeed } from "@@/test/contracts/backend/harness";
import {
  decodeDoc,
  encodeDoc,
  fakeCodec,
  memoryFile,
} from "@@/test/fakes/excel-file";
import { SEED_CATEGORIES, categoriesTable } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import type { LocalDate, StatusMode } from "@/tracker/types";
import * as ops from "@/backends/ops/table-ops";
import type { TrackerDocument } from "@/backends/ops/table-ops";
import { must } from "@@/test/helpers/must";
import { sheetDataXml, worksheetXml, xlsxBytes } from "@@/test/helpers/xlsx";
import { TrackerError } from "@/errors";
import { ExcelBackend } from "./backend";

const HEADER = [
  "Company",
  "Title",
  "Status",
  "Added on",
  "Updated on",
  "Notes",
];

/** A tracker document with the seed side tabs and the given data rows. */
function trackerDoc(
  rows: string[][] = [],
  statusMode: StatusMode = "single",
): TrackerDocument {
  return {
    tables: {
      main: [HEADER, ...rows],
      statuses: statusesTable(SEED_LABELS),
      settings: settingsTable({ statusMode }),
      categories: categoriesTable(SEED_CATEGORIES),
    },
    rules: [],
  };
}

const ACME = ["Acme", "Eng", "Applied", "2026-03-01", "2026-03-01", ""];
const GLOBEX = ["Globex", "Designer", "Saved", "", "2026-03-02", ""];

/** The two data rows in the order that the sort would change. */
function unsortedPair(): string[][] {
  const sorted = ops.sortDocument(trackerDoc([ACME, GLOBEX])).doc.tables.main;
  return sorted[1]?.[0] === "Acme" ? [GLOBEX, ACME] : [ACME, GLOBEX];
}

const TODAY: LocalDate = "2026-03-15";

function setup(doc: TrackerDocument, opts: { readOnly?: boolean } = {}) {
  const file = memoryFile(encodeDoc(doc));
  const backend = new ExcelBackend(file, {
    codec: fakeCodec(),
    today: () => TODAY,
    readOnly: opts.readOnly,
  });
  return { file, backend, stored: () => decodeDoc(file.bytes) };
}

runBackendContract("excel", async (seed: ContractSeed) => {
  const doc: TrackerDocument = {
    tables: {
      main: structuredClone(seed.tables.main),
      statuses: structuredClone(seed.tables.statuses ?? []),
      settings: structuredClone(seed.tables.settings ?? []),
      categories: structuredClone(seed.tables.categories ?? []),
    },
    rules: [
      ...(seed.userRules ?? []).map((spec) => ({ ours: false, spec })),
      ...(seed.ourRules ?? []).map((spec) => ({ ours: true, spec })),
    ],
    ...(seed.formulas ? { formulas: new Set(seed.formulas) } : {}),
  };
  const file = memoryFile(encodeDoc(doc));
  const backend = new ExcelBackend(file, {
    codec: fakeCodec(),
    today: () => seed.today,
  });
  return {
    backend,
    formatsOnLoad: true,
    read: async () => structuredClone(decodeDoc(file.bytes).tables),
    readRules: async () => {
      const stored = decodeDoc(file.bytes);
      return {
        ours: stored.rules.filter((r) => r.ours).length,
        user: stored.rules.filter((r) => !r.ours).map((r) => String(r.spec)),
      };
    },
  };
});

describe("ExcelBackend", () => {
  it("read-only: a write throws FileNotWritable without reading the file", async () => {
    const { backend, file } = setup(trackerDoc([ACME]), { readOnly: true });
    const err = await backend
      .insertRow({ company: "Initech", title: "QA" })
      .catch((e: unknown) => e);
    expect(err).toMatchObject({ code: "FileNotWritable" });
    expect(file.reads).toBe(0);
    expect(file.writes).toBe(0);
  });

  it("read-only load reads the rows as stored and writes nothing", async () => {
    const { backend, file } = setup(trackerDoc(unsortedPair()), {
      readOnly: true,
    });
    const before = file.bytes;
    const { rows } = await backend.load();
    expect(rows.length).toBe(2);
    expect(file.writes).toBe(0);
    expect(file.bytes).toEqual(before);
  });

  it("an out-of-place file is sorted and written once; a tidy one is not written again (M7)", async () => {
    const { backend, file } = setup(trackerDoc(unsortedPair()));
    await backend.load();
    expect(file.writes).toBe(1);
    await backend.load();
    await backend.load();
    expect(file.writes).toBe(1);
  });

  it("load adds the blank side tabs and writes them (M7)", async () => {
    const doc = trackerDoc([ACME]);
    doc.tables.statuses = [];
    doc.tables.categories = [];
    const { backend, stored } = setup(doc);
    await backend.load();
    expect(stored().tables.statuses.length).toBeGreaterThan(1);
    expect(stored().tables.categories.length).toBeGreaterThan(1);
  });

  it("a file without Company and Title is refused with SchemaInvalid and not written", async () => {
    const doc = trackerDoc();
    doc.tables.main = [
      ["Name", "Other"],
      ["x", "y"],
    ];
    const { backend, file } = setup(doc);
    await expect(backend.load()).rejects.toMatchObject({
      code: "SchemaInvalid",
    });
    expect(file.writes).toBe(0);
  });

  it("a conflicting change is refused with the current values and writes nothing", async () => {
    const { backend, file } = setup(trackerDoc([ACME]));
    const { rows } = await backend.load(); // tidies the seed once
    const before = file.bytes;
    const writes = file.writes;
    const err = await backend
      .setStatus(must(rows[0], "the row").ref, "Interview", ["Saved"])
      .catch((e: unknown) => e);
    expect(err).toMatchObject({
      code: "Conflict",
      current: { Status: "Applied" },
    });
    expect(file.writes).toBe(writes);
    expect(file.bytes).toEqual(before);
  });

  it("a save the file refuses leaves the file as it was and reports the reason (M12)", async () => {
    const { backend, file, stored } = setup(trackerDoc([ACME]));
    const before = file.bytes;
    file.problem("FileInUse", "write");
    await expect(
      backend.insertRow({ company: "Initech", title: "QA" }),
    ).rejects.toMatchObject({
      code: "FileInUse",
      message: "another program is using it",
    });
    file.clearProblem();
    expect(file.bytes).toEqual(before);
    expect(stored().tables.main.length).toBe(2);
  });

  it("a missing file fails every call with FileMissing and writes nothing (M12)", async () => {
    const { backend, file } = setup(trackerDoc([ACME]));
    file.problem("FileMissing");
    await expect(backend.load()).rejects.toMatchObject({ code: "FileMissing" });
    await expect(
      backend.insertRow({ company: "Initech", title: "QA" }),
    ).rejects.toMatchObject({ code: "FileMissing" });
    expect(file.writes).toBe(0);
  });

  it("an edit another program saved is kept by the next save (M9)", async () => {
    const { backend, file } = setup(trackerDoc([ACME]));
    await backend.load();
    file.replace(
      encodeDoc(trackerDoc([ACME, ["Initech", "QA", "Saved", "", "", ""]])),
    );
    await backend.insertRow({ company: "Hooli", title: "PM" });
    const titles = decodeDoc(file.bytes)
      .tables.main.slice(1)
      .map((r) => r[0]);
    expect(titles).toEqual(
      expect.arrayContaining(["Acme", "Initech", "Hooli"]),
    );
  });

  it("runs calls one at a time, in order, and saves each (M10)", async () => {
    const { backend, file, stored } = setup(trackerDoc());
    await Promise.all(
      ["A", "B", "C", "D"].map((c) =>
        backend.insertRow({ company: c, title: "t" }),
      ),
    );
    expect(file.writes).toBe(4);
    expect(
      stored()
        .tables.main.slice(1)
        .map((r) => r[0])
        .sort(),
    ).toEqual(["A", "B", "C", "D"]);
  });

  it("a refused call writes nothing, and the next call sees the earlier save", async () => {
    const { backend, file } = setup(trackerDoc([ACME]));
    const [ok, bad] = await Promise.allSettled([
      backend.insertRow({ company: "Initech", title: "QA" }),
      backend.insertRow({ company: "Initech", title: "QA" }),
    ]);
    expect(ok.status).toBe("fulfilled");
    expect(bad).toMatchObject({ status: "rejected" });
    expect(file.writes).toBe(1);
  });
});

describe("file problems (excel PRD §7)", () => {
  const problems = [
    ["FileMissing", "both"],
    ["FileInUse", "both"],
    ["FileAccess", "both"],
    ["FileNotWritable", "write"],
  ] as const;

  it.each(problems)(
    "%s: the reading or the save fails, and the file is left as it was",
    async (code, on) => {
      const { backend, file } = setup(trackerDoc([ACME]));
      await backend.load(); // tidy once, before the problem
      const before = file.bytes;
      const writes = file.writes;
      file.problem(code, on);
      await expect(
        backend.insertRow({ company: "Initech", title: "QA" }),
      ).rejects.toMatchObject({ code });
      if (on === "both")
        await expect(backend.load()).rejects.toMatchObject({ code });
      file.clearProblem();
      expect(file.bytes).toEqual(before);
      expect(file.writes).toBe(writes);
    },
  );

  it("a file that cannot be written fails a load that has to tidy it, and is read again later (M12)", async () => {
    const { backend, file, stored } = setup(trackerDoc(unsortedPair()));
    file.problem("FileNotWritable", "write");
    await expect(backend.load()).rejects.toMatchObject({
      code: "FileNotWritable",
    });
    expect(stored().tables.main.slice(1)).toEqual(
      trackerDoc(unsortedPair()).tables.main.slice(1),
    );
    file.clearProblem();
    const { rows } = await backend.load();
    expect(rows.length).toBe(2);
    expect(file.writes).toBe(1);
  });

  it("access withdrawn: a later read after access returns works again (M11)", async () => {
    const { backend, file } = setup(trackerDoc([ACME]));
    file.problem("FileAccess");
    await expect(backend.load()).rejects.toMatchObject({ code: "FileAccess" });
    file.clearProblem();
    await expect(backend.load()).resolves.toMatchObject({
      rows: [expect.anything()],
    });
  });
});

describe("refused files (excel PRD §4.4, M5)", () => {
  it.each(["FileEncrypted", "FileNotExcel"] as const)(
    "%s: the file is refused with its code, and no call writes it",
    async (code) => {
      const bytes = new Uint8Array([0xd0, 0xcf, 0x11]);
      const file = memoryFile(bytes);
      const refused = new ExcelBackend(file, {
        today: () => TODAY,
        codec: {
          ...fakeCodec(),
          readWorkbook: () => {
            throw new TrackerError(code, "refused");
          },
        },
      });
      await expect(refused.load()).rejects.toMatchObject({ code });
      await expect(
        refused.insertRow({ company: "Initech", title: "QA" }),
      ).rejects.toMatchObject({ code });
      expect(file.writes).toBe(0);
      expect(file.bytes).toEqual(bytes);
    },
  );
});

describe("checkKeepable (excel PRD §4.4)", () => {
  it("runs the tidy of the first change in memory and writes nothing, though the file would change", async () => {
    const bytes = encodeDoc(trackerDoc(unsortedPair()));
    const file = memoryFile(bytes);
    const backend = new ExcelBackend(file, {
      codec: fakeCodec(),
      today: () => TODAY,
    });
    await expect(backend.checkKeepable()).resolves.toBeUndefined();
    expect(file.writes).toBe(0);
    expect(file.bytes).toEqual(bytes);
  });

  it("throws the codec's refusal and writes nothing", async () => {
    const file = memoryFile(encodeDoc(trackerDoc([ACME])));
    const refusing = new ExcelBackend(file, {
      today: () => TODAY,
      codec: {
        ...fakeCodec(),
        writeWorkbook: () => {
          throw new TrackerError("FileUnsupported", "a rule that moves");
        },
      },
    });
    await expect(refusing.checkKeepable()).rejects.toMatchObject({
      code: "FileUnsupported",
    });
    expect(file.writes).toBe(0);
  });
});

/** A file as Excel saves it: its jobs in the given order, with the extra worksheet XML after the data. */
function savedFile(jobs: string[][], after = "", formula = ""): Uint8Array {
  const data = sheetDataXml([HEADER, ...jobs]);
  const withFormula =
    formula === ""
      ? data
      : data.replace("</row></sheetData>", `${formula}</row></sheetData>`);
  return xlsxBytes([
    { name: "Tracker", xml: worksheetXml(withFormula, after) },
  ]);
}

/** Two jobs in tidy order: Globex (Offer) above Acme (Rejected, Closed). */
const SORTED_PAIR = [
  ["Globex", "Ops", "Offer", "2026-03-01", "2026-03-03", ""],
  ["Acme", "Eng", "Rejected", "2026-03-01", "2026-03-02", "first"],
];

describe("checkKeepable on a file as Excel saved it (excel PRD §4.4)", () => {
  it("refuses a sorted one-job file with an array formula before anything is written", async () => {
    const file = memoryFile(
      savedFile(
        [SORTED_PAIR[0] as string[]],
        "",
        '<c r="G2"><f t="array" ref="G2">C2</f><v>1</v></c>',
      ),
    );
    const backend = new ExcelBackend(file, { today: () => TODAY });
    await expect(backend.checkKeepable()).rejects.toMatchObject({
      code: "FileUnsupported",
    });
    expect(file.writes).toBe(0);
  });

  it("refuses a sorted file with a rule that refers to a whole range by absolute rows, before anything is written", async () => {
    const rule =
      '<conditionalFormatting sqref="A2:A500"><cfRule type="expression" dxfId="0" priority="1"><formula>COUNTIF($A$2:$A$500,$A2)&gt;1</formula></cfRule></conditionalFormatting>';
    const file = memoryFile(savedFile(SORTED_PAIR, rule));
    const backend = new ExcelBackend(file, { today: () => TODAY });
    await expect(backend.checkKeepable()).rejects.toMatchObject({
      code: "FileUnsupported",
    });
    expect(file.writes).toBe(0);
  });

  it("opens a plain sorted file, and writes nothing", async () => {
    const bytes = savedFile(SORTED_PAIR);
    const file = memoryFile(bytes);
    const backend = new ExcelBackend(file, { today: () => TODAY });
    await expect(backend.checkKeepable()).resolves.toBeUndefined();
    expect(file.writes).toBe(0);
    expect(file.bytes).toEqual(bytes);
  });
});
