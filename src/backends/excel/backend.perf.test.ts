/** excel LLD §12.6: a save and the reload after it on a big tracker. Run by `npm run perf`. */
import { expect, it } from "vitest";
import { baseTables, ref } from "@@/test/contracts/backend/harness";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import { FakeHandles } from "@@/test/fakes/excel/handles";
import { trackerBytes } from "@@/test/fakes/excel/tracker";
import { must } from "@@/test/helpers/must";
import { XlsxBackend } from "./backend";
import { FileSource } from "./file";

const ROWS = 2000;
const BUDGET_MS = 500;
const RUNS = 5;

async function bigTracker() {
  const tables = baseTables();
  const header = must(tables.main[0]);
  tables.main = [
    header,
    ...Array.from({ length: ROWS }, (_, i) => [
      `Company ${i}`,
      "Engineer",
      "Applied",
      "2026-03-01",
      "2026-03-01",
      `notes for job ${i}`,
      "computed",
    ]),
  ];
  // The last column is the user's: a formula in every row.
  const formulas = Array.from({ length: ROWS }, (_, i) => `${i + 1}:6`);
  const handle = new FakeFileHandle(
    "Big.xlsx",
    await trackerBytes(tables, { formulas }),
  );
  const handles = new FakeHandles();
  await handles.put("id", handle.asHandle());
  const source = new FileSource(handles, "id", "Big.xlsx");
  return new XlsxBackend(source, { today: () => "2026-03-15" });
}

it(`saves a status and reloads ${ROWS} rows within ${BUDGET_MS} ms`, async () => {
  const backend = await bigTracker();
  await backend.load(); // the first load formats the file
  const times: number[] = [];
  for (let run = 0; run < RUNS; run++) {
    const { rows } = await backend.load();
    const row = must(rows.find((r) => r.company === `Company ${run + 1000}`));
    const from = performance.now();
    await backend.setStatus(
      ref(row.company, row.title, row.ref.rowNumber),
      "Tech interview",
      ["Applied"],
    );
    const after = await backend.load();
    times.push(performance.now() - from);
    expect(after.rows).toHaveLength(ROWS);
  }
  const median = must([...times].sort((a, b) => a - b)[Math.floor(RUNS / 2)]);
  console.log(`setStatus + reload: ${median.toFixed(0)} ms (median)`);
  expect(median).toBeLessThan(BUDGET_MS);
}, 30_000);
