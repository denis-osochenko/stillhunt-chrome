/**
 * excel PRD §3: whatever sequence of changes is saved, the file stays one the
 * next read accepts, and no job or user cell is lost. Seeded, so a failure
 * repeats.
 */
import { describe, expect, it } from "vitest";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import { FakeHandles } from "@@/test/fakes/excel/handles";
import { fixture } from "@@/test/fakes/excel/workbook";
import { must } from "@@/test/helpers/must";
import type { TrackerRow } from "@/tracker/types";
import { XlsxBackend } from "./backend";
import { FileSource } from "./file";

const STEPS = 40;

/** A small seeded generator (mulberry32). */
function random(seed: number) {
  let a = seed;
  return (n: number): number => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n) | 0;
  };
}

/** What a job holds that no status change may touch. */
const identity = (r: TrackerRow) =>
  JSON.stringify([r.company, r.title, r.addedOn, r.extra]);

async function onFixture(name: string) {
  const handle = new FakeFileHandle("Jobs.xlsx", await fixture(name));
  const handles = new FakeHandles();
  await handles.put("id", handle.asHandle());
  const source = new FileSource(handles, "id", "Jobs.xlsx");
  return new XlsxBackend(source, { today: () => "2026-03-15" });
}

describe.each(["excel-windows", "excel-mac", "google-sheets"])(
  "random changes to the %s fixture",
  (name) => {
    it.each([1, 2, 3])(
      "keep every job (seed %i)",
      async (seed) => {
        const pick = random(seed);
        const backend = await onFixture(name);
        let { rows, schema } = await backend.load();
        for (let step = 0; step < STEPS; step++) {
          const kind = pick(4);
          const expected = rows.map(identity);
          const row = must(rows[pick(rows.length)]);
          const label = must(schema.labels[pick(schema.labels.length)]).label;
          if (kind === 0) {
            const company = `New ${step}`;
            await backend.insertRow({ company, title: "T", status: label });
          } else if (kind === 1 || kind === 2) {
            await backend.setStatus(row.ref, label, row.status);
          } else {
            await backend.updateCells(
              row.ref,
              { Notes: `step ${step}` },
              { Notes: row.notes ?? "" },
            );
          }
          ({ rows, schema } = await backend.load());
          if (kind === 0) {
            expect(rows).toHaveLength(expected.length + 1);
            const before = rows.filter((r) => r.company !== `New ${step}`);
            expect(before.map(identity).sort()).toEqual([...expected].sort());
          } else {
            expect(rows.map(identity).sort()).toEqual([...expected].sort());
          }
        }
      },
      30_000,
    );
  },
);
