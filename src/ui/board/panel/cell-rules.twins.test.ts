import { expect, it } from "vitest";
import { rowKey } from "@/tracker/keys";
import type { TrackerRow } from "@/tracker/types";
import { makesDuplicate } from "./cell-rules";

const job = rowKey("Acme", "Engineer");
const row = (key: string, company = "Acme"): TrackerRow => ({
  ref: { key, rowNumber: 2 },
  company,
  title: "Engineer",
  status: [],
  extra: {},
});

it("a twin row may keep its job, and no other row may take it", () => {
  const twins = [row(`${job}\u0000a`), row(`${job}\u0000b`)];
  const other = row(rowKey("Globex", "Engineer"), "Globex");
  const [first] = twins as [TrackerRow];
  expect(makesDuplicate(twins, first, "company", "ACME")).toBe(false);
  expect(makesDuplicate([...twins, other], other, "company", "Acme")).toBe(
    true,
  );
});
