import { expect, it } from "vitest";
import { excelTracker } from "@@/test/helpers/excel-backend";
import { baseTables, ref } from "@@/test/contracts/backend/harness";
import { rowKey } from "@/tracker/keys";

/** excel LLD §9.2: one status change with its re-sort and the load after it. */
const BUDGET_MS = 300;

it("changes a status among 2,000 rows within the budget", async () => {
  const tables = baseTables();
  const header = [
    "Company",
    "Title",
    "Link",
    "Status",
    "Added on",
    "Updated on",
    "Salary",
    "Notes",
    "Referral",
  ];
  tables.main = [
    header,
    ...Array.from({ length: 2000 }, (_, i) => [
      `Company ${i}`,
      `Title ${i}`,
      `https://example.com/jobs/${i}`,
      "Applied",
      "2026-03-01",
      "2026-03-01",
      "100k",
      "n".repeat(200),
      "Ann",
    ]),
  ];
  const { backend } = excelTracker(
    { tables, today: "2026-03-15" },
    { tidyOnLoad: true },
  );
  await backend.load();
  const target = ref("Company 1500", "Title 1500", 1502);
  expect(target.key).toBe(rowKey("Company 1500", "Title 1500"));

  const times: number[] = [];
  let expected = ["Applied"];
  let at = target;
  for (const label of ["Offer", "Saved", "Applied", "Offer", "Saved"]) {
    const start = performance.now();
    const result = await backend.setStatus(at, label, expected);
    await backend.load();
    times.push(performance.now() - start);
    expected = [label];
    at = result.ref;
  }
  times.sort((a, b) => a - b);
  console.info(`median ${times[2]?.toFixed(0)} ms of ${times.map(Math.round)}`);
  expect(times[2]).toBeLessThan(BUDGET_MS);
});
