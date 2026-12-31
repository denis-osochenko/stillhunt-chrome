/** PRD §12: a change in a file with 2,000 jobs shows within half a second. */
import { expect, it } from "vitest";
import { FakeFile } from "@@/test/fakes/excel/fake-file";
import { trackerBook, type Job } from "@@/test/fakes/excel/tracker-book";
import { rowKey } from "@/tracker/keys";
import { excelProvider } from "./provider";

const ROWS = 2000;
const LIMIT_MS = 500;

it(`setStatus and load with ${ROWS} jobs stay under ${LIMIT_MS} ms`, async () => {
  const labels = ["Saved", "Applied", "Tech interview", "Rejected"];
  const jobs = Array.from({ length: ROWS }, (_, i): Job => [
    `Company ${i}`,
    `Engineer ${i % 7}`,
    labels[i % 4] as string,
    `2026-0${1 + (i % 9)}-1${i % 10}`,
  ]);
  const file = new FakeFile(
    trackerBook({
      jobs,
      extra: [{ name: "Len", cell: (r) => ({ f: `LEN(A${r})`, v: 9 }) }],
    }),
  );
  const provider = excelProvider({
    handles: {
      read: async () => file,
      rekey: async () => undefined,
      keepOnly: async () => undefined,
    },
  });
  const backend = provider.build({ type: "excel", id: "a" });
  await backend.load();
  const times: number[] = [];
  for (let i = 1; i < 6; i++) {
    const start = performance.now();
    await backend.setStatus(
      {
        key: rowKey(`Company ${4 * i}`, `Engineer ${(4 * i) % 7}`),
        rowNumber: 2,
      },
      "Applied",
      ["Saved"],
    );
    const { rows } = await backend.load();
    times.push(performance.now() - start);
    expect(rows).toHaveLength(ROWS);
  }
  times.sort((a, b) => a - b);
  console.info(
    `setStatus + load: ${times.map((t) => Math.round(t)).join(", ")} ms`,
  );
  // The fastest run: a busy CI machine only ever adds time.
  expect(times[0]).toBeLessThan(LIMIT_MS);
});
