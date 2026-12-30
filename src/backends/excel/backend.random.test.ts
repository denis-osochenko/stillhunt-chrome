import { expect, it } from "vitest";
import { categoriesNamesTable } from "@/tracker/categories";
import { toLocalDate } from "@/tracker/dates";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import { statusesTable } from "@/tracker/tabs";
import type { TrackerRow } from "@/tracker/types";
import { MemoryBackend } from "@/backends/memory";
import type { TrackerBackend } from "@/backends/types";
import { normTables } from "@@/test/contracts/backend/harness";
import { excelBackend, readTables } from "@@/test/helpers/excel-backend";
import { FakeFile } from "@@/test/helpers/file-handle";
import { must } from "@@/test/helpers/must";
import { makeXlsx, partText } from "@@/test/helpers/xlsx";

// Random work on a file and on the in-memory reference must end the same, and
// what the user attached to a job must still be on that job.
const HEADER = ["Company", "Title", "Status", "Updated on", "Notes", "Check"];
const LABELS = SEED_LABELS.map((l) => l.label);
const JOBS = 8;

/** Repeatable numbers from 0 to n - 1. */
function dice(seed: number): (n: number) => number {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((s / 0x80000000) * n);
  };
}

async function start(roll: (n: number) => number) {
  const jobs = Array.from({ length: JOBS }, (_, i) => [
    `Co ${i}`,
    "Dev",
    must(LABELS[roll(LABELS.length)]),
    46000 + roll(30),
    "",
  ]);
  const statuses = statusesTable(SEED_LABELS);
  const categories = categoriesNamesTable();
  const comments = jobs.map((_, i) => `<comment ref="A${i + 2}" n="${i}"/>`);
  const file = new FakeFile(
    "t.xlsx",
    await makeXlsx({
      tabs: [
        {
          name: "Tracker",
          rows: [HEADER, ...jobs.map((r, i) => [...r, `=A${i + 2}|Co ${i}`])],
          rels: [{ id: "c", kind: "comments", target: "../comments1.xml" }],
        },
        { name: "Statuses", rows: statuses },
        { name: "Categories", rows: categories },
        // One cell per job, which must go on showing that job.
        { name: "Mine", rows: jobs.map((_, i) => [`=Tracker!$A$${i + 2}|x`]) },
      ],
      parts: {
        "xl/comments1.xml": {
          xml: `<comments><commentList>${comments.join("")}</commentList></comments>`,
        },
      },
    }),
  );
  const memory = new MemoryBackend(
    {
      tables: {
        main: [HEADER, ...jobs.map((r, i) => [...r, `Co ${i}`])],
        statuses,
        settings: [],
        categories,
      },
      rules: [],
      formulas: new Set(jobs.map((_, i) => `${i + 1}:5`)),
    },
    { today: () => "2026-12-20" },
  );
  const excel = excelBackend(file, {
    today: () => "2026-12-20",
    formatOnLoad: false,
  });
  return { file, memory, excel };
}

type Step = (b: TrackerBackend) => Promise<unknown>;

function step(
  roll: (n: number) => number,
  jobs: readonly TrackerRow[],
  n: number,
): Step {
  const row = must(jobs[roll(jobs.length)]);
  const label = must(LABELS[roll(LABELS.length)]);
  const day = `2026-11-1${roll(9)}`;
  switch (roll(5)) {
    case 0:
      return (b) =>
        b.insertRow({ company: `New ${n}`, title: "Dev", status: label });
    case 1:
      return (b) => b.updateCells(row.ref, { Notes: `note ${n}` }, {});
    case 2:
      return (b) => b.updateCells(row.ref, { "Updated on": day }, {});
    default:
      return (b) => b.setStatus(row.ref, label, row.status);
  }
}

it.each([1, 2, 3, 4, 5, 6])("random work, seed %i", async (seed) => {
  const roll = dice(seed);
  const { file, memory, excel } = await start(roll);
  let { rows } = await memory.load();
  await excel.load();
  for (let n = 0; n < 25; n++) {
    const run = step(roll, rows, n);
    expect(await run(excel), `step ${n}`).toEqual(await run(memory));
    rows = (await memory.load()).rows;
  }

  const values = (t: Parameters<typeof normTables>[0]) =>
    normTables(t).main.map((r) => [
      ...r.slice(0, 3),
      toLocalDate(Number(r[3]) || (r[3] ?? "")), // a serial number in a file
      r[4],
    ]);
  expect(values(await readTables(file.bytes))).toEqual(
    values(memory.doc.tables),
  );

  const main = await partText(file.bytes, "xl/worksheets/sheet1.xml");
  const mine = await partText(file.bytes, "xl/worksheets/sheet4.xml");
  const comments = await partText(file.bytes, "xl/comments1.xml");
  const shown = [...mine.matchAll(/<f>Tracker!\$A\$(\d+)<\/f>/g)];
  for (let i = 0; i < JOBS; i++) {
    const key = rowKey(`Co ${i}`, "Dev");
    const at = must(rows.find((r) => r.ref.key === key)).ref.rowNumber;
    expect(Number(shown[i]?.[1]), `Co ${i}`).toBe(at);
    expect(comments).toContain(`<comment ref="A${at}" n="${i}"/>`);
    expect(main).toContain(`<c r="F${at}" t="str"><f>A${at}</f>`);
  }
});
