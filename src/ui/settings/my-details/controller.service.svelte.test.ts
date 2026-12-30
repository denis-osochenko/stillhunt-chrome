// @vitest-environment happy-dom
/** The section over the real worker service: whatever the user does and however Google fails, both end with one list. */
import { flushSync } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import type { MemoryBackend } from "@/backends/memory";
import type { DetailRequest } from "@/service/contract/tracker-rpc";
import { parseDetails } from "@/tracker/details";
import { make, settled } from "@@/test/helpers/details-controller.svelte";
import { must } from "@@/test/helpers/must";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";

const H = ["Name", "Value"];
const START = [H, ["Full name", "Ann"], ["Email", "e"], ["Phone", "+48"]];

/** The next change reaches Google and its answer is lost, or neither. */
function fail(b: MemoryBackend, arrives: boolean): void {
  const run = b.changeDetail.bind(b);
  vi.spyOn(b, "changeDetail").mockImplementationOnce(async (...args) => {
    if (arrives) await run(...args);
    throw new TrackerError("Offline", "x");
  });
}

async function open() {
  await fakeBrowser.storage.local.clear();
  const b = await seeded();
  b.doc = { ...b.doc, tables: { ...b.doc.tables, details: START } };
  const svc = serviceFor(b);
  await svc.load();
  const snap = must(await stored());
  const t = make(must(snap.details));
  t.worker.rpc.mockImplementation((async (method: string, p: unknown) => {
    if (method === "tracker.undoRemoval")
      return svc.undoRemoval(p as { id: string });
    if (method === "tracker.ackFailed")
      return svc.ackFailed(p as { ids: string[] });
    const { change, id, after } = p as DetailRequest;
    return svc.write({ type: "changeDetail", change }, { id, after });
  }) as never);
  return {
    ...t,
    b,
    /** Lets Google answer everything and the page see it. */
    async end() {
      for (let i = 0; i < 40; i++) await settled();
      do await svc.retry();
      while (must(await stored()).pendingWrites > 0);
      t.push({ ...snap, ...must(await stored()) });
      for (let i = 0; i < 10; i++) await settled();
      flushSync();
    },
    sheet: () =>
      parseDetails(b.doc.tables.details).map((d) => [d.name, d.value]),
  };
}

beforeEach(() => fakeBrowser.reset());

it("edits right after Remove and Undo stay on screen as they are in the sheet", async () => {
  const t = await open();
  t.ctl.remove(t.row("Email").id);
  t.ctl.undo();
  t.edit(t.row("Full name").id, "value", "Ann Lee");
  t.edit(t.row("Phone").id, "value", "+1 999");
  for (let i = 0; i < 40; i++) await settled();
  expect(t.list()).toEqual([
    ["Full name", "Ann Lee"],
    ["Email", "e"],
    ["Phone", "+1 999"],
  ]);
  expect(t.sheet()).toEqual(t.list());
  expect(t.row("Phone").saved?.value).toBe("+1 999");
});

it("text typed for a refused new detail never reaches the row somebody else added", async () => {
  const t = await open();
  fail(t.b, false);
  const id = t.add();
  t.edit(id, "name", "Site");
  for (let i = 0; i < 10; i++) await settled();
  const theirs = [...START, ["Site", "theirs"]];
  t.b.doc = { ...t.b.doc, tables: { ...t.b.doc.tables, details: theirs } };
  t.edit(id, "value", "mine");
  await t.end();
  expect(t.row("Site").value).toBe("theirs");
  t.edit(t.row("Site").id, "value", t.row("Site").value);
  await t.end();
  expect(t.b.doc.tables.details).toEqual(theirs);
});

/** Numbers below `n`, the same for the same seed. */
function dice(seed: number) {
  let x = seed * 2654435761;
  return (n: number) => {
    x = (Math.imul(x ^ (x >>> 15), 2246822519) + 0x9e3779b9) >>> 0;
    return (x >>> 8) % n;
  };
}

describe("any order of actions, answered or not", () => {
  it.each(Array.from({ length: 40 }, (_, i) => i + 1))(
    "ends with the list of the sheet (%i)",
    async (seed) => {
      const t = await open();
      const roll = dice(seed);
      for (let step = 0; step < 9; step++) {
        if (roll(4) === 0) fail(t.b, roll(2) === 0);
        const row = t.ctl.rows[roll(Math.max(1, t.ctl.rows.length))];
        const act = roll(6);
        if (act === 0) t.edit(t.add(), "name", `New ${step}`);
        else if (row && act === 1) t.edit(row.id, "name", `Name ${step}`);
        else if (row && act <= 3) t.edit(row.id, "value", `v${step}`);
        else if (row && act === 4) t.ctl.remove(row.id);
        else if (act === 5) t.ctl.undo();
        for (let i = roll(4); i > 0; i--) await settled();
      }
      await t.end();
      expect(t.list()).toEqual(t.sheet());
      for (const r of t.ctl.rows)
        expect(r.saved).toEqual({ name: r.name, value: r.value });
    },
  );
});
