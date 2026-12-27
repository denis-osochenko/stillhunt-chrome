import { describe, expect, it } from "vitest";
import { rowKey } from "./keys";
import { resolveRow } from "./rows";
import { followJob, isTwinKey, jobName, tellApart, twinKey } from "./twins";
import type { TrackerRow } from "./types";

const K = rowKey("Acme", "Dev");
function job(rowNumber: number, notes = "", title = "Dev"): TrackerRow {
  return {
    ref: { key: rowKey("Acme", title), rowNumber },
    company: "Acme",
    title,
    status: ["Saved"],
    notes,
    extra: {},
  };
}
const keys = (rows: TrackerRow[]) => rows.map((r) => r.ref.key);
const key = (rows: TrackerRow[], i: number) => keys(rows)[i] ?? "";
const found = (rows: TrackerRow[], k: string) => {
  const r = resolveRow(rows, { key: k, rowNumber: 0 });
  return r.ok ? r.row.ref.rowNumber : r.code;
};

describe("tellApart", () => {
  it("leaves jobs with a name of their own alone", () => {
    const rows = [job(2), job(3, "", "Lead")];
    expect(tellApart(rows)).toBe(rows);
    expect(isTwinKey(K)).toBe(false);
  });

  it("gives each job of one name its own key, wherever it stands", () => {
    const rows = tellApart([job(2, "a"), job(3, "b"), job(4, "", "Lead")]);
    expect(new Set(keys(rows)).size).toBe(3);
    expect(keys(rows).map(jobName)).toEqual([K, K, rowKey("Acme", "Lead")]);
    expect(keys(rows).map(isTwinKey)).toEqual([true, true, false]);
    const moved = tellApart([job(2, "b"), job(3, "a")]);
    expect(keys(moved)).toEqual([key(rows, 1), key(rows, 0)]);
  });

  it("counts rows with the same content", () => {
    const two = tellApart([job(2), job(3)]);
    expect(new Set(keys(two)).size).toBe(2);
    // With the total in it, no key of three stands for a row of the two that are left.
    const three = keys(tellApart([job(2), job(3), job(4)]));
    expect(three.some((k) => keys(two).includes(k))).toBe(false);
  });
});

describe("resolveRow for jobs of one name", () => {
  const rows = tellApart([job(2, "a"), job(3, "b")]);

  it("finds the job a key was made for, also after it moved or got its name back", () => {
    const a = key(rows, 0);
    expect(found(rows, a)).toBe(2);
    expect(found(tellApart([job(2, "b"), job(3, "a")]), a)).toBe(3);
    expect(found([job(5, "a")], a)).toBe(5);
  });

  it("never takes another job of the name for it", () => {
    const a = key(rows, 0);
    expect(found(tellApart([job(2, "changed"), job(3, "b")]), a)).toBe(
      "AmbiguousRow",
    );
    expect(found([job(3, "b")], a)).toBe("AmbiguousRow");
    expect(found([job(3, "b", "Lead")], a)).toBe("RowNotFound");
    expect(found(rows, K)).toBe("AmbiguousRow");
    const same = tellApart([job(2), job(3)]);
    expect(found([job(3)], key(same, 0))).toBe("AmbiguousRow");
  });
});

describe("followJob", () => {
  const before = tellApart([job(2, "a"), job(3, "b")]);

  it("follows the job that changed and the one that did not", () => {
    const after = tellApart([job(2, "b"), job(3, "new")]);
    expect(followJob(key(before, 0), before, after)).toBe(key(after, 1));
    expect(followJob(key(before, 1), before, after)).toBe(key(after, 0));
  });

  it("follows one of two rows that were the same", () => {
    const same = tellApart([job(2), job(3)]);
    const after = tellApart([job(2), job(3, "new")]);
    expect(followJob(key(same, 1), same, after)).toBe(key(after, 1));
  });

  it("follows a job that begins or stops sharing its name", () => {
    const one = [job(2, "a")];
    expect(followJob(K, one, before)).toBe(key(before, 0));
    expect(followJob(key(before, 0), before, one)).toBe(K);
  });

  it("does not jump to the other job when its own is gone, or guess", () => {
    const a = key(before, 0);
    expect(followJob(a, before, [job(3, "b")])).toBe(a);
    expect(followJob(a, before, [])).toBe(a);
    expect(followJob(a, before, tellApart([job(2, "x"), job(3, "y")]))).toBe(a);
    expect(followJob("gone", before, before)).toBe("gone");
  });

  it("the key is made of everything in the row", () => {
    const base = job(2);
    const changed: Partial<TrackerRow>[] = [
      { link: "https://a.test" },
      { status: ["Applied"] },
      { addedOn: "2026-12-01" },
      { updatedOn: "2026-12-01" },
      { salary: "1" },
      { notes: "n" },
      { extra: { Source: "x" } },
    ];
    const made = changed.map((c) => twinKey({ ...base, ...c }));
    expect(new Set([twinKey(base), ...made]).size).toBe(changed.length + 1);
  });
});
