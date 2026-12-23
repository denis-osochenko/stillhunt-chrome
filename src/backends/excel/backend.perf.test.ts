/** Perf budget (`npm run perf`): a save of a 2,000-job file. */
import { expect, it } from "vitest";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { SEED_LABELS } from "@/tracker/labels";
import { settingsTable, statusesTable } from "@/tracker/tabs";
import { createFakeFile } from "@@/test/fakes/fake-file";
import { workbookFile } from "@@/test/helpers/excel-files";
import { ExcelBackend } from "./backend";

it("loads and saves 2,000 jobs within budget", async () => {
  const jobs = Array.from({ length: 2000 }, (_, i) => [
    `Company ${i}`,
    "Engineer",
    "https://example.com/jobs/1234567890",
    "Saved",
    46000,
    46000,
    "100k",
    "A note about the job",
  ]);
  const file = createFakeFile(
    await workbookFile({
      tables: {
        main: [[...STANDARD_COLUMNS], ...jobs],
        statuses: statusesTable(SEED_LABELS),
        settings: settingsTable({ statusMode: "single" }),
      },
    }),
  );
  const backend = new ExcelBackend(async () => file, file.name);
  await backend.load();

  let start = performance.now();
  await backend.load();
  const unchanged = performance.now() - start;
  start = performance.now();
  await backend.insertRow({
    company: "New",
    title: "Job",
    status: "Saved",
    updatedOn: "2026-12-23",
  });
  const save = performance.now() - start;
  start = performance.now();
  await backend.load();
  const reload = performance.now() - start;

  expect(unchanged).toBeLessThan(100);
  expect(save).toBeLessThan(500);
  expect(reload).toBeLessThan(1000);
});
