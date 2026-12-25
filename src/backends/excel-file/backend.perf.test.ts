import { describe, expect, it } from "vitest";
import { fakeFileHandle, fakeHandleStore } from "@@/test/fakes/file-handle";
import { ref } from "@@/test/contracts/backend/harness";
import { STANDARD_COLUMNS } from "@/tracker/columns";
import { ExcelBackend } from "./backend";
import { TrackerFile } from "./file";
import { Workbook } from "./book/workbook";
import { newWorkbook } from "./template";

const ROWS = 2000;
const SERIAL = 46082; // 2026-03-01

/** A formatted tracker with 2,000 jobs, as bytes. */
async function trackerBytes(): Promise<Uint8Array> {
  const book = await Workbook.open(await newWorkbook("single"));
  const main = book.main();
  for (let n = 1; n <= ROWS; n++) {
    const fields: Record<string, string | number> = {
      Company: `Company ${n}`,
      Title: `Title ${n}`,
      Status: "Applied",
      "Added on": SERIAL,
      "Updated on": SERIAL,
    };
    STANDARD_COLUMNS.forEach((name, c) => {
      const v = fields[name];
      if (v !== undefined) main.set(n, c, v);
    });
  }
  return book.save();
}

describe("Excel backend with 2,000 rows", () => {
  it("one status change and a load take under 500 ms (median of 5)", async () => {
    const handle = fakeFileHandle({
      name: "jobs.xlsx",
      bytes: await trackerBytes(),
    });
    const backend = new ExcelBackend(
      new TrackerFile(fakeHandleStore({ f1: handle }), "f1"),
      { today: () => "2026-03-15" },
    );
    await backend.load(); // seeds and formats once, outside the timing
    const times: number[] = [];
    let label = "Tech interview";
    let expected = "Applied";
    for (let i = 0; i < 5; i++) {
      const started = performance.now();
      await backend.setStatus(ref("Company 1000", "Title 1000", 2), label, [
        expected,
      ]);
      await backend.load();
      times.push(performance.now() - started);
      [label, expected] = [expected, label];
    }
    times.sort((a, b) => a - b);
    const median = times[2] ?? Number.POSITIVE_INFINITY;
    expect(median).toBeLessThan(500);
  });
});

describe("the perf fixture", () => {
  it("holds every job row", async () => {
    const book = await Workbook.open(await trackerBytes());
    expect(book.main().table().length).toBe(ROWS + 1);
  });
});
