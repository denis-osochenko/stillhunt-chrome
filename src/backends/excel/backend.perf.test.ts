import { expect, it } from "vitest";
import { FakeFile, fakeHandles } from "@@/test/fakes/excel/file";
import { rowKey } from "@/tracker/keys";
import { SEED_LABELS } from "@/tracker/labels";
import { ExcelBackend } from "./backend";
import { TrackerFile } from "./file";
import { newWorkbook } from "./new-workbook";
import { Workbook } from "./workbook";

const ROWS = 2000;
/** Excel storage PRD §3: a change is saved within half a second. */
const BUDGET_MS = 500;

/** A tracker with 2,000 jobs, all columns filled. */
async function big(): Promise<FakeFile> {
  const w = await Workbook.open(await newWorkbook("single"));
  const { doc } = w;
  const main = [
    doc.tables.main[0] ?? [],
    ...Array.from({ length: ROWS }, (_, i) => [
      `Company ${i}`,
      `Senior engineer ${i}`,
      `https://example.com/jobs/${i}`,
      SEED_LABELS[i % SEED_LABELS.length]?.label ?? "",
      "",
      "",
      `${40 + (i % 60)},000`,
      `Talked to somebody about team ${i}. `.repeat(4),
    ]),
  ];
  w.writeCells(
    main.slice(1).flatMap((row, r) =>
      row.map((value, columnIndex) => ({
        rowIndex: r + 1,
        columnIndex,
        value:
          columnIndex === 4 || columnIndex === 5
            ? `2026-${String(1 + (r % 12)).padStart(2, "0")}-15`
            : String(value),
        isDate: columnIndex === 4 || columnIndex === 5,
      })),
    ),
  );
  w.tidy();
  return new FakeFile(await w.bytes());
}

it("saves a change to 2,000 jobs within half a second, also right after another", async () => {
  const file = await big();
  const backend = new ExcelBackend(
    new TrackerFile(fakeHandles({ a: file }), "a"),
  );
  await backend.load();
  const times: number[] = [];
  const timed = async (run: () => Promise<unknown>): Promise<void> => {
    const start = performance.now();
    await run();
    times.push(performance.now() - start);
  };
  await timed(() =>
    backend.insertRow({ company: "Acme", title: "Dev", status: "Saved" }),
  );
  await timed(() =>
    backend.setStatus({ key: rowKey("Acme", "Dev"), rowNumber: 2 }, "Applied", [
      "Saved",
    ]),
  );
  await timed(() => backend.load());
  expect((await backend.load()).rows).toHaveLength(ROWS + 1);
  expect(
    times.every((t) => t < BUDGET_MS),
    times.map(Math.round).join(),
  ).toBe(true);
}, 60_000);
