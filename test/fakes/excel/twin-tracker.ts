/** An Excel tracker with two rows of one job, told apart by their notes. */
import { FakeFile } from "./fake-file";
import { makeBook } from "./make-book";
import { trackerSpec, type Job } from "./tracker-book";

const NOTES_COLUMN = 7;

/** `jobs` in the order given, each with its notes; status mode One status per job. */
export function twinTracker(jobs: [Job, string][]): FakeFile {
  const spec = trackerSpec({ mode: "single", jobs: jobs.map(([j]) => j) });
  jobs.forEach(([, notes], i) => {
    const row = spec.sheets[0]?.rows?.[i + 1];
    if (row) row[NOTES_COLUMN] = notes;
  });
  return new FakeFile(makeBook(spec), "jobs.xlsx");
}

export const twin = (status: string): Job => [
  "Acme",
  "Engineer",
  status,
  "2026-03-04",
];
