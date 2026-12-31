import { PRODUCT_NAME } from "@/config";
import { describe, expect, it, vi } from "vitest";
import type { ContractFactory } from "@@/test/contracts/backend/harness";
import { runNewStatusContract } from "@@/test/contracts/backend/new-status";
import { runBackendContract } from "@@/test/contracts/backend/suite";
import { CheckedFile } from "@@/test/fakes/excel/checked-file";
import { FakeFile } from "@@/test/fakes/excel/fake-file";
import {
  bookOfTables,
  googleDownload,
  JOBS,
  trackerBook,
} from "@@/test/fakes/excel/tracker-book";
import { must } from "@@/test/helpers/must";
import { TrackerError } from "@/errors";
import { rowKey } from "@/tracker/keys";
import { ExcelBackend } from "./backend";
import { Book } from "./book";
import { OoxmlError } from "./ooxml/error";
import { TrackerFile } from "./tracker-file";

const TODAY = "2026-03-15";
function backendOn(file: FakeFile, slept: number[] = []) {
  const sleep = async (ms: number) => void slept.push(ms);
  const tracker = new TrackerFile(file, sleep);
  return new ExcelBackend(async () => tracker, { today: () => TODAY, sleep });
}
const bookIn = (file: FakeFile) => Book.open(must(file.bytes));
const ref = (company: string, title: string, rowNumber: number) => ({
  key: rowKey(company, title),
  rowNumber,
});

const harness: ContractFactory = async (seed) => {
  const file = new CheckedFile(
    bookOfTables(seed.tables, {
      rules: [...(seed.userRules ?? []), ...(seed.ourRules ?? [])],
      ...(seed.formulas ? { formulas: seed.formulas } : {}),
    }),
  );
  return {
    backend: backendOn(file),
    tidies: true,
    noColumns: "FileProblem",
    read: async () => (await bookIn(file)).doc.tables,
    readRules: async () => {
      const frame = (await bookIn(file)).mainSheet.frame;
      const rules = [...frame.descendants()]
        .filter((e) => e.name === "formula")
        .map((e) => e.text);
      const user = rules.filter((f) => !f.includes("stillhunt:v1"));
      return { ours: rules.length - user.length, user };
    },
  };
};

runBackendContract("excel", harness);
runNewStatusContract("excel", harness);

describe("ExcelBackend", () => {
  it("one save holds the change, the sort and the tidying; the next read writes nothing", async () => {
    const file = new CheckedFile(trackerBook({ without: ["Settings"] }));
    const backend = backendOn(file);
    const { ref: at } = await backend.setStatus(
      ref("Initech", "Analyst", 5),
      "Offer",
      ["Tech interview"],
    );
    expect(at.rowNumber).toBe(2);
    expect(file.saves).toBe(1);
    const { rows, schema } = await backend.load();
    expect(file.saves).toBe(1);
    expect(rows.map((r) => r.company)[0]).toBe("Initech");
    expect(rows[0]?.updatedOn).toBe(TODAY);
    expect(schema.categories.filter((c) => c.color)).toHaveLength(4);
  });

  it.each<[string, (b: ExcelBackend) => Promise<unknown>]>([
    ["a new job", (b) => b.insertRow({ company: "A", title: "b" })],
    ["a move", (b) => b.setStatus(ref("Initech", "Analyst", 5), "Offer", [])],
    ["a label", (b) => b.addLabels([{ label: "X", category: "Applied" }])],
    ["a setting", (b) => b.setSetting("freshHours", "72")],
    ["a status mode", (b) => b.setStatusMode("single")],
    [
      "a detail",
      (b) => b.changeDetail({ kind: "add", name: "Site", value: "s" }),
    ],
  ])(
    "%s waits while the file is no tracker, and is not written",
    async (_, act) => {
      const file = new CheckedFile(
        bookOfTables({
          main: [
            ["Firm", "Title"],
            ["Acme", "a"],
          ],
        }),
      );
      await expect(act(backendOn(file))).rejects.toMatchObject({
        code: "FileProblem",
        file: { reason: "notTracker" },
      });
      expect(file.saves).toBe(0);
    },
  );

  it("content that turns out not to fit while writing is named, and nothing is saved", async () => {
    const file = new CheckedFile(trackerBook());
    const backend = backendOn(file);
    await backend.load();
    const { saves } = file;
    vi.spyOn(Book.prototype, "bytes").mockRejectedValueOnce(
      new OoxmlError("unsupported", "a thing"),
    );
    await expect(
      backend.insertRow({ company: "A", title: "b", status: "Saved" }),
    ).rejects.toMatchObject({
      code: "FileProblem",
      message: expect.stringContaining("it contains a thing"),
    });
    expect(file.saves).toBe(saves);
  });

  it("a new job stands above the others of its day", async () => {
    const file = new CheckedFile(
      trackerBook({ jobs: [["A", "x", "Saved", TODAY], ...JOBS] }),
    );
    const backend = backendOn(file);
    const at = await backend.insertRow({ company: "New", title: "y" });
    const again = await backend.insertRow({
      company: "Old",
      title: "y",
      status: "Applied",
      updatedOn: "2026-03-01",
    });
    const { rows } = await backend.load();
    expect(rows.map((r) => r.company)).toEqual([
      "A",
      "Globex",
      "Acme",
      "Old",
      "Hooli",
      "Initech",
      "New",
    ]);
    expect([at.rowNumber, again.rowNumber]).toEqual([7, 5]);
  });

  it("starts again when another program saved meanwhile, and keeps its change", async () => {
    const file = new CheckedFile(trackerBook());
    const backend = backendOn(file);
    file.beforeClose = () =>
      file.change(trackerBook({ jobs: [...JOBS, ["Late", "z", "Saved", ""]] }));
    await backend.setStatus(ref("Acme", "Engineer", 3), "Rejected", [
      "Applied",
    ]);
    const { rows } = await backend.load();
    expect(rows.map((r) => [r.company, r.status[0]])).toContainEqual([
      "Late",
      "Saved",
    ]);
    expect(rows.find((r) => r.company === "Acme")?.status).toContain(
      "Rejected",
    );
    expect(file.aborts).toBe(1);
  });

  it("finds a conflict with the change that came meanwhile", async () => {
    const file = new CheckedFile(trackerBook());
    file.beforeClose = () =>
      file.change(
        trackerBook({
          jobs: JOBS.map((j) =>
            j[0] === "Acme" ? [j[0], j[1], "Offer", j[3]] : j,
          ),
        }),
      );
    await expect(
      backendOn(file).setStatus(ref("Acme", "Engineer", 3), "Rejected", [
        "Applied",
      ]),
    ).rejects.toMatchObject({ code: "Conflict" });
    expect(file.saves).toBe(0);
  });

  it("gives up after three changed files", async () => {
    const file = new FakeFile(trackerBook());
    const other = trackerBook();
    const busy = () => {
      file.change(other);
      file.beforeClose = busy;
    };
    file.beforeClose = busy;
    await expect(backendOn(file).load()).rejects.toMatchObject({
      code: "FileProblem",
      file: { reason: "locked" },
    });
    expect([file.saves, file.aborts]).toEqual([0, 3]);
  });

  it("a file deleted meanwhile is not made anew", async () => {
    const file = new FakeFile(trackerBook());
    file.beforeClose = () => file.change(null);
    await expect(backendOn(file).load()).rejects.toMatchObject({
      file: { reason: "missing" },
    });
    expect(file.bytes).toBeNull();
  });

  it("reads once more when the bytes make no sense, then names the reason", async () => {
    const slept: number[] = [];
    const file = new FakeFile(new Uint8Array([80, 75, 3]));
    const read = file.getFile.bind(file);
    file.getFile = async () => {
      const f = await read();
      file.bytes = new Uint8Array(googleDownload());
      return f;
    };
    await backendOn(file, slept).load();
    expect(slept).toEqual([200]);

    const cases: [Uint8Array, object][] = [
      [new TextEncoder().encode("a text"), { reason: "unreadable" }],
      [
        trackerBook({
          main: {
            after: `<mergeCells><mergeCell ref="A2:A3"/></mergeCells>`,
          },
        }),
        { reason: "unsupported", what: "cells merged across several jobs" },
      ],
      [bookOfTables({ main: [["Foo"], ["a"]] }), { reason: "notTracker" }],
    ];
    for (const [bytes, reason] of cases) {
      const bad = new FakeFile(bytes);
      await expect(backendOn(bad).load()).rejects.toMatchObject({
        code: "FileProblem",
        file: reason,
      });
      expect([bad.saves, bad.lastModified]).toEqual([0, 1000]);
    }
  });

  it.each(["Statuses", "Categories", "Settings"])(
    "refuses a job list in a tab named %s, untouched",
    async (name) => {
      const file = new FakeFile(
        trackerBook({
          main: { name },
          without: ["Statuses", "Categories", "Settings"],
        }),
      );
      const backend = backendOn(file);
      for (const read of [() => backend.inspect(), () => backend.load()])
        await expect(read()).rejects.toThrow(
          `contains a job list in a tab named “${name}”, which ${PRODUCT_NAME} can't keep safely`,
        );
      expect([file.saves, file.lastModified]).toEqual([0, 1000]);
    },
  );

  it("speaks of the file, not of the sheet", async () => {
    const file = new FakeFile(
      trackerBook({
        extra: [
          { name: "F", cell: () => ({ f: "1+1", v: 2 }) },
          { name: "N", cell: () => 5 },
        ],
      }),
    );
    const write = (column: string) =>
      backendOn(file).updateCells(
        ref("Acme", "Engineer", 3),
        { [column]: "x" },
        {},
      );
    await expect(write("F")).rejects.toThrow(
      /^This cell holds a formula in the file\.$/,
    );
    await expect(write("N")).rejects.toThrow(
      /^This cell holds a number or a date in the file\. Edit it there\.$/,
    );
    await expect(write("Z")).rejects.toBeInstanceOf(TrackerError);
  });

  it("previews without a write, with read access only", async () => {
    const file = new FakeFile(
      bookOfTables({ main: [["Company", "Title"], ["a", "b"], [], ["c"]] }),
    );
    const asked: (string | undefined)[] = [];
    file.queryPermission = async (o?: { mode?: "read" | "readwrite" }) => {
      asked.push(o?.mode);
      return "granted";
    };
    expect(await backendOn(file).inspect()).toEqual({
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
      dataRows: 2,
      canEdit: true,
    });
    expect([file.saves, asked]).toEqual([0, ["read"]]);
  });
});
