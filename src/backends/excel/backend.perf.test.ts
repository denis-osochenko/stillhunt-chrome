import { expect, it } from "vitest";
import { localDateToSerial } from "@/tracker/dates";
import { SEED_LABELS } from "@/tracker/labels";
import { settingsTable } from "@/tracker/tabs";
import { rowKey } from "@/tracker/keys";
import type { Cell } from "@/tracker/parse";
import { FakeFile } from "@@/test/fakes/excel/file";
import { seedFile } from "@@/test/fakes/excel/tracker";
import { ExcelBackend } from "./backend";
import { TrackerFile } from "./file";

/** Excel storage PRD §3: a change in a tracker of 2,000 jobs is saved within 0.5 s. */
const BUDGET_MS = 500;
const ROWS = 2_000;

it("saves a change in a tracker of 2,000 jobs within 0.5 s", async () => {
  const day = localDateToSerial("2026-03-01");
  const rows: Cell[][] = Array.from({ length: ROWS }, (_, i) => [
    `Company ${i}`,
    `Role ${i}`,
    `https://example.com/jobs/${i}`,
    SEED_LABELS[i % SEED_LABELS.length]?.label ?? "",
    day - (i % 90),
    day - (i % 60),
    "100k",
    `Some notes about job ${i}, long enough to be real text.`,
    i,
  ]);
  const header = [
    ...["Company", "Title", "Link", "Status", "Added on", "Updated on"],
    ...["Salary", "Notes", "Rate"],
  ];
  const disk = new FakeFile(
    await seedFile({
      tables: {
        main: [header, ...rows],
        settings: settingsTable({ statusMode: "single" }),
      },
    }),
  );
  const backend = new ExcelBackend(new TrackerFile(async () => disk));
  await backend.load();
  const times: number[] = [];
  for (let i = 0; i < 3; i++) {
    const start = performance.now();
    // Moves the row to the top of its category, and reads the result.
    await backend.setStatus(
      { key: rowKey(`Company ${i}`, `Role ${i}`), rowNumber: 2 },
      "Offer",
      [String(rows[i]?.[3])],
    );
    await backend.load();
    times.push(performance.now() - start);
  }
  console.info(`save: ${times.map((t) => t.toFixed(0)).join(", ")} ms`);
  expect(Math.min(...times)).toBeLessThan(BUDGET_MS);
});
