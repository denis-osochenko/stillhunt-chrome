import { describe, expect, it, vi } from "vitest";
import type { TrackerErrorInfo } from "@/errors";
import type { WriteOutcome } from "@/service/contract/outcomes";
import { rowKey } from "@/tracker/keys";
import type { TrackerRow } from "@/tracker/types";
import type { Services } from "@/ui/shared/services";
import {
  createEdits,
  failedSaveText,
  type EditDeps,
  type Tracked,
} from "./edits";

const GLOBEX = rowKey("Globex", "");
const GLOBEX_ENGINEER = rowKey("Globex", "Engineer");
const GLOBEX_INC = rowKey("Globex Inc", "");
const ACME = rowKey("Acme", "");
const OFFLINE_COPY =
  "Can't reach Google right now. Check your connection and try again.";
const GENERIC_COPY = "Something went wrong. Try again.";

const done = (result: unknown = {}): WriteOutcome => ({
  status: "done",
  result,
});
const failed = (
  code: TrackerErrorInfo["code"],
  message: string,
  current?: Record<string, string>,
): WriteOutcome => ({
  status: "failed",
  error: { code, message, ...(current ? { current } : {}) },
});

function makeRow(over: Partial<TrackerRow> = {}): TrackerRow {
  return {
    ref: { key: GLOBEX, rowNumber: 3 },
    company: "Globex",
    title: "",
    status: ["Applied"],
    updatedOn: "2026-12-17",
    notes: "old note",
    extra: {},
    ...over,
  };
}

interface Seen {
  method: string;
  params: Record<string, unknown>;
}

function makeDeps(opts: {
  row: TrackerRow | undefined;
  selected?: string | null;
  answer: () => WriteOutcome | Promise<WriteOutcome>;
}) {
  let selected: string | null = opts.selected ?? null;
  let seq = 0;
  const tracked: Tracked[] = [];
  const seen: Seen[] = [];
  const select = vi.fn((key: string | null) => {
    selected = key;
  });
  const toast = vi.fn((text: string) => void text);
  const reload = vi.fn(async () => {});
  const reloadAfter = vi.fn<EditDeps["reloadAfter"]>(async () => {});
  const untrack = vi.fn((e: Tracked) => {
    const i = tracked.indexOf(e);
    if (i !== -1) tracked.splice(i, 1);
  });
  const rpc = vi.fn(async (method: string, params: unknown) => {
    seen.push({ method, params: params as Record<string, unknown> });
    return opts.answer();
  });
  const deps: EditDeps = {
    rpc: rpc as unknown as Services["rpc"],
    rowOf: () => opts.row,
    nextId: () => `inflight:${++seq}`,
    track: (write) => {
      const e: Tracked = { write, settled: false };
      tracked.push(e);
      return e;
    },
    untrack,
    reload,
    reloadAfter,
    selected: () => selected,
    select,
    toast,
  };
  return {
    edits: createEdits(deps),
    deps,
    rpc,
    select,
    toast,
    reload,
    reloadAfter,
    untrack,
    tracked,
    seen,
    /** What clicking a card does: moves the selection outside the edit path. */
    setSelected: (key: string | null) => {
      selected = key;
    },
    get selected(): string | null {
      return selected;
    },
  };
}

describe("createEdits", () => {
  it("renaming Company returns the new key, moves the selection and re-reads", async () => {
    const h = makeDeps({
      row: makeRow(),
      selected: GLOBEX,
      answer: () => done(),
    });
    expect(await h.edits.edit(GLOBEX, "Company", "Globex Inc")).toEqual({
      ok: true,
      key: GLOBEX_INC,
    });
    expect(h.seen).toEqual([
      {
        method: "tracker.updateCells",
        params: {
          ref: { key: GLOBEX, rowNumber: 3 },
          changes: { Company: "Globex Inc" },
          expected: { Company: "Globex" },
        },
      },
    ]);
    expect(h.select.mock.calls).toEqual([[GLOBEX_INC]]);
    expect(h.selected).toBe(GLOBEX_INC);
    expect(h.reload).toHaveBeenCalledTimes(1);
    expect(h.tracked).toHaveLength(1);
    expect(h.tracked[0]).toMatchObject({ settled: true });
    expect(h.tracked[0]?.write).toEqual({
      id: "inflight:1",
      type: "updateCells",
      key: GLOBEX,
      changes: { Company: "Globex Inc" },
      attempts: 0,
    });
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("renaming Title folds the new title into the key", async () => {
    const h = makeDeps({
      row: makeRow({ title: "Engineer" }),
      answer: () => done(),
    });
    expect(
      await h.edits.edit(GLOBEX_ENGINEER, "Title", "Senior Engineer"),
    ).toEqual({
      ok: true,
      key: rowKey("Globex", "Senior Engineer"),
    });
    expect(h.select).not.toHaveBeenCalled(); // the panel was on no card
  });

  it("a plain cell keeps its key and never moves the selection", async () => {
    const h = makeDeps({
      row: makeRow(),
      selected: GLOBEX,
      answer: () => done(),
    });
    expect(await h.edits.edit(GLOBEX, "Notes", "new note")).toEqual({
      ok: true,
      key: GLOBEX,
    });
    // The code re-selects the key it started from: the selection does not move.
    expect(h.select.mock.calls).toEqual([[GLOBEX]]);
    expect(h.seen[0]?.params).toMatchObject({
      expected: { Notes: "old note" },
    });
  });

  it("a conflict returns the sheet's value; useMine retries against it", async () => {
    let n = 0;
    const h = makeDeps({
      row: makeRow(),
      answer: () =>
        ++n === 1 ? failed("Conflict", "changed", { Notes: "theirs" }) : done(),
    });
    expect(await h.edits.edit(GLOBEX, "Notes", "mine")).toEqual({
      conflict: "theirs",
    });
    expect(h.seen[0]?.params).toMatchObject({
      expected: { Notes: "old note" },
    });
    expect(h.untrack).toHaveBeenCalledTimes(1);
    expect(h.tracked).toHaveLength(0);
    expect(h.reloadAfter.mock.calls).toMatchObject([[{ code: "Conflict" }]]);
    expect(await h.edits.useMine(GLOBEX, "Notes", "mine")).toEqual({
      ok: true,
      key: GLOBEX,
    });
    expect(h.seen[1]?.params).toMatchObject({ expected: { Notes: "theirs" } });
    expect(h.tracked).toHaveLength(1);
    expect(h.tracked[0]?.settled).toBe(true);
  });

  it("a conflict whose current lacks the header falls back to its first value", async () => {
    const h = makeDeps({
      row: makeRow(),
      answer: () => failed("Conflict", "changed", { Salary: "100" }),
    });
    expect(await h.edits.edit(GLOBEX, "Notes", "mine")).toEqual({
      conflict: "100",
    });
  });

  it("a conflict with no current values yields empty text", async () => {
    const h = makeDeps({
      row: makeRow(),
      answer: () => failed("Conflict", "changed"),
    });
    expect(await h.edits.edit(GLOBEX, "Notes", "mine")).toEqual({
      conflict: "",
    });
  });

  it("a successful edit clears the remembered conflict", async () => {
    let n = 0;
    const h = makeDeps({
      row: makeRow(),
      answer: () =>
        ++n === 1 ? failed("Conflict", "c", { Notes: "theirs" }) : done(),
    });
    await h.edits.edit(GLOBEX, "Notes", "mine");
    await h.edits.edit(GLOBEX, "Notes", "mine again");
    // Nothing remembered: useMine falls back to the row's value, not "theirs".
    await h.edits.useMine(GLOBEX, "Notes", "mine");
    expect(h.seen[2]?.params).toMatchObject({
      expected: { Notes: "old note" },
    });
  });

  it("useMine without a remembered conflict uses the row's current value", async () => {
    const h = makeDeps({ row: makeRow(), answer: () => done() });
    expect(await h.edits.useMine(GLOBEX, "Notes", "mine")).toEqual({
      ok: true,
      key: GLOBEX,
    });
    expect(h.seen[0]?.params).toMatchObject({
      expected: { Notes: "old note" },
    });
  });

  it("an explicit expected wins over the row's value", async () => {
    const h = makeDeps({ row: makeRow(), answer: () => done() });
    await h.edits.edit(GLOBEX, "Notes", "mine", "the starting text");
    expect(h.seen[0]?.params).toMatchObject({
      expected: { Notes: "the starting text" },
    });
  });

  it("Offline: untracked, the reason returned, silent while the card is open", async () => {
    const h = makeDeps({
      row: makeRow(),
      selected: GLOBEX,
      answer: () => failed("Offline", "boom"),
    });
    expect(await h.edits.edit(GLOBEX, "Notes", "x")).toEqual({
      error: OFFLINE_COPY,
    });
    expect(h.untrack).toHaveBeenCalledTimes(1);
    expect(h.tracked).toHaveLength(0);
    expect(h.selected).toBe(GLOBEX);
    expect(h.toast).not.toHaveBeenCalled();
    expect(h.reloadAfter.mock.calls).toMatchObject([[{ code: "Offline" }]]);
  });

  it("a failed rename restores the selection and stays silent on the same card", async () => {
    const h = makeDeps({
      row: makeRow(),
      selected: GLOBEX,
      answer: () => failed("Offline", "boom"),
    });
    expect(await h.edits.edit(GLOBEX, "Company", "Globex Inc")).toEqual({
      error: OFFLINE_COPY,
    });
    expect(h.select.mock.calls).toEqual([[GLOBEX_INC], [GLOBEX]]);
    expect(h.selected).toBe(GLOBEX);
    expect(h.toast).not.toHaveBeenCalled();
  });

  it("a failure toasts the exact failedSaveText only once the panel moved on", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const h = makeDeps({
      row: makeRow(),
      selected: GLOBEX,
      answer: async () => {
        await gate;
        return failed("Offline", "boom");
      },
    });
    const shown = h.edits.edit(GLOBEX, "Notes", "x");
    h.setSelected(ACME); // another card was clicked while the write ran
    release();
    expect(await shown).toEqual({ error: OFFLINE_COPY });
    expect(h.toast.mock.calls).toEqual([
      [`A change to Globex couldn't be saved: ${OFFLINE_COPY}`],
    ]);
  });

  it("failedSaveText names the row and carries the error copy", () => {
    expect(
      failedSaveText("Acme", { code: "FormulaCell", message: "formula" }),
    ).toBe("A change to Acme couldn't be saved: formula");
    expect(failedSaveText("Acme", { code: "Offline", message: "x" })).toBe(
      `A change to Acme couldn't be saved: ${OFFLINE_COPY}`,
    );
  });

  it("a row that is gone returns the generic error without an rpc", async () => {
    const h = makeDeps({ row: undefined, answer: () => done() });
    expect(await h.edits.edit(GLOBEX, "Notes", "x")).toEqual({
      error: GENERIC_COPY,
    });
    expect(h.rpc).not.toHaveBeenCalled();
    expect(h.tracked).toHaveLength(0);
  });

  it("an rpc that throws reads as a failed outcome", async () => {
    const h = makeDeps({
      row: makeRow(),
      selected: GLOBEX,
      answer: () => {
        throw Object.assign(new Error("boom"), { code: "Offline" });
      },
    });
    expect(await h.edits.edit(GLOBEX, "Notes", "x")).toEqual({
      error: OFFLINE_COPY,
    });
    expect(h.untrack).toHaveBeenCalledTimes(1);
    expect(h.tracked).toHaveLength(0);
    expect(h.toast).not.toHaveBeenCalled();
  });
});

it("the way to a card's name now ends, however refused renames cross", async () => {
  const key = (title: string) => rowKey("Globex", title);
  const answers: ((o: WriteOutcome) => void)[] = [];
  const h = makeDeps({ row: undefined, answer: () => done() });
  let there = true;
  const edits = createEdits({
    ...h.deps,
    rowOf: (k) =>
      there ? makeRow({ ref: { key: k, rowNumber: 3 } }) : undefined,
    rpc: (() =>
      new Promise((r) => answers.push(r))) as unknown as Services["rpc"],
  });
  const saves = [
    edits.edit(key("x"), "Title", "y"),
    edits.edit(key("y"), "Title", "x"),
    edits.edit(key("z"), "Title", "y"),
  ];
  for (const answer of answers) answer(failed("Duplicate", "x"));
  await Promise.all(saves);
  there = false;
  for (const title of ["x", "y", "z"])
    expect(edits.keyNow(key(title))).toBe(key(title));
});
