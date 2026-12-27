/** Changes to My details that run later, or build on one that was refused (my-details HLD §4.7, §4.9, §4.13). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { MemoryBackend } from "@/backends/memory";
import type { WriteOp } from "@/backends/types";
import { TrackerError } from "@/errors";
import type { DetailChange } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { restoreOf } from "@@/test/helpers/details";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";
import { NOTES_CAP, detailNotes } from "./detail-changes";

const TAB: Cell[][] = [
  ["Name", "Value", "Notes"],
  ["GitHub", "gh", "mine"],
  ["", "no name", "keep"],
  ["Phone", "+48", "work"],
  ["github", "lower", "old"],
];
const PHONE = restoreOf({ name: "Phone", value: "+48", after: "GitHub" });
const GITHUB = restoreOf({ name: "GitHub", value: "gh", after: null });

const op = (change: DetailChange): WriteOp => ({
  type: "changeDetails",
  change,
});
const tab = (b: MemoryBackend) => b.doc.tables.details;
const failures = async () =>
  (await stored())?.failed?.map((f) => [f.company, f.error.code]);

/** A service on TAB; `write` queues while `offline`, and `retry` runs what waits. */
async function start(rows = TAB) {
  const b = await seeded();
  b.doc = {
    ...b.doc,
    tables: { ...b.doc.tables, details: structuredClone(rows) },
  };
  const svc = serviceFor(b);
  await svc.load();
  const real = b.changeDetails.bind(b);
  let offline = false;
  vi.spyOn(b, "changeDetails").mockImplementation((c, copy) =>
    offline ? Promise.reject(new TrackerError("Offline")) : real(c, copy),
  );
  const write = (c: DetailChange) => svc.write(op(c));
  return {
    b,
    svc,
    write,
    /** Queues the changes while offline; then `meanwhile`, and the queue runs. */
    async later(changes: DetailChange[], meanwhile = () => {}) {
      offline = true;
      for (const c of changes) expect((await write(c)).status).toBe("queued");
      offline = false;
      meanwhile();
      await svc.retry();
    },
    edit(rows: Cell[][]) {
      b.doc = { ...b.doc, tables: { ...b.doc.tables, details: rows } };
    },
    /** The next change is written, but its answer is lost. */
    loseAnswer() {
      vi.mocked(b.changeDetails).mockImplementationOnce(async (c, copy) => {
        await real(c, copy);
        throw new TrackerError("Offline");
      });
    },
  };
}

beforeEach(() => fakeBrowser.reset());
afterEach(() => vi.restoreAllMocks());

describe("Undo of a removal the page has no answer to", () => {
  it.each([
    ["Phone", PHONE],
    ["GitHub", GITHUB],
  ])(
    "%s: the queue ran it later; the row is back as it was",
    async (name, undo) => {
      const t = await start();
      await t.later([{ kind: "remove", name, id: "r" }]);
      expect(tab(t.b)).toHaveLength(TAB.length - 1);
      expect(await t.write({ ...undo, follows: "r" })).toMatchObject({
        status: "done",
      });
      expect(tab(t.b)).toEqual(TAB);
    },
  );

  it("sent together with the removal, as when the page closes", async () => {
    const t = await start();
    await Promise.all([
      t.write({ kind: "remove", name: "GitHub", id: "r" }),
      t.write({ ...GITHUB, follows: "r" }),
    ]);
    expect(tab(t.b)).toEqual(TAB);
  });

  it("the answer was lost: the lower row stays, and Undo gives back the exact row", async () => {
    const t = await start();
    t.loseAnswer();
    expect(
      (await t.write({ kind: "remove", name: "GitHub", id: "r" })).status,
    ).toBe("queued");
    // A new worker takes over.
    const next = serviceFor(t.b);
    await next.retry();
    expect(tab(t.b)?.at(-1)).toEqual(["github", "lower", "old"]);
    await next.write(op({ ...GITHUB, follows: "r" }));
    expect(tab(t.b)).toEqual(TAB);
  });

  it("the removal was taken back before it ran: a value changed in the sheet stays", async () => {
    const t = await start();
    const edited = structuredClone(TAB);
    edited[3] = ["Phone", "new", "work"];
    t.edit(edited);
    expect((await t.write({ ...PHONE, follows: "r" })).status).toBe("done");
    expect(tab(t.b)).toEqual(edited);
  });
});

describe("a rename whose answer was lost, when the old name stands in another row", () => {
  const rename = {
    kind: "rename",
    name: "GitHub",
    to: "Code",
    id: "n",
  } as const;
  const code = ["Code", "gh", "mine"];

  it.each<[string, DetailChange, Cell[][]]>([
    [
      "a value typed after it",
      { kind: "setValue", name: "Code", value: "new", follows: "n" },
      [["Code", "new", "mine"], ...TAB.slice(2)],
    ],
    [
      "a removal after it",
      { kind: "remove", name: "Code", id: "r", follows: "n" },
      TAB.slice(2),
    ],
  ])("%s reaches the renamed row", async (_, next, want) => {
    const t = await start();
    t.loseAnswer();
    expect((await t.write(rename)).status).toBe("queued");
    // A new worker takes over.
    const svc = serviceFor(t.b);
    await svc.write(op(next));
    expect(tab(t.b)).toEqual([TAB[0], ...want]);
    expect(await failures()).toEqual([]);
  });

  it("a row of the old name that somebody adds meanwhile stays as it is", async () => {
    const t = await start(TAB.slice(0, 4));
    t.loseAnswer();
    await t.write(rename);
    const now = [TAB[0], code, ...TAB.slice(2, 4), ["GitHub", "precious"]];
    t.edit(now as Cell[][]);
    await t.svc.retry();
    expect(tab(t.b)).toEqual(now);
    expect(await failures()).toEqual([]);
    expect(await detailNotes.all()).toEqual([]);
  });

  it("the lower row stays as it is, also when the new name was changed by hand meanwhile", async () => {
    const t = await start();
    t.loseAnswer();
    await t.write(rename);
    const now = [TAB[0], ["Repo", "gh", "mine"], ...TAB.slice(2)] as Cell[][];
    await t.later(
      [{ kind: "setValue", name: "Code", value: "typed", follows: "n" }],
      () => t.edit(now),
    );
    expect(tab(t.b)).toEqual(now);
    expect(await failures()).toEqual([["GitHub", "RowNotFound"]]);
  });

  it("the note is there as long as the rename is in the queue", async () => {
    const t = await start();
    let queued: unknown;
    const keep = detailNotes.keep;
    vi.spyOn(detailNotes, "keep").mockImplementation(async (needed) => {
      queued = (await fakeBrowser.storage.local.get("sh:queue"))["sh:queue"];
      return keep(needed);
    });
    await t.write(rename);
    expect(queued).toEqual([]);
    expect(await detailNotes.all()).toEqual([]);
  });

  it("a discarded one leaves nothing behind; a removed row stays for its Undo", async () => {
    const t = await start();
    await t.write({ kind: "remove", name: "Phone", id: "r" });
    vi.mocked(t.b.changeDetails).mockImplementationOnce(async (_, copy) => {
      await copy?.keep({ renamed: { others: 1, rest: ["gh", "mine"] } });
      throw new TrackerError("Offline");
    });
    await t.write(rename);
    expect(await detailNotes.all()).toHaveLength(2);
    await t.svc.discardPending();
    expect((await detailNotes.all()).map((n) => n.id)).toEqual(["r"]);
  });

  it("is still refused when it was not written and somebody took the name", async () => {
    const t = await start();
    vi.mocked(t.b.changeDetails).mockImplementationOnce(async (_, copy) => {
      await copy?.keep({ renamed: { others: 1, rest: ["gh", "mine"] } });
      throw new TrackerError("Offline");
    });
    await t.write(rename);
    const now = [...TAB, ["Code", "theirs"]];
    t.edit(now);
    await t.svc.retry();
    expect(tab(t.b)).toEqual(now);
    expect(await failures()).toEqual([["GitHub", "Duplicate"]]);
  });
});

describe("a rename of a row that is gone, when another row has the new name", () => {
  const theirs = [...TAB.slice(0, 3), ["Mobile", "999 precious"]] as Cell[][];
  const rename = {
    kind: "rename",
    name: "Phone",
    to: "Mobile",
    id: "n",
  } as const;
  const value = {
    kind: "setValue",
    name: "Mobile",
    value: "111",
    follows: "n",
  } as const;

  it("is refused at the first try, and so is the value typed after it", async () => {
    const t = await start(theirs);
    const answers = await Promise.all([t.write(rename), t.write(value)]);
    for (const a of answers)
      expect(a).toMatchObject({
        status: "failed",
        error: {
          code: "RowNotFound",
          message: "“Phone” is no longer in your sheet.",
        },
      });
    expect(tab(t.b)).toEqual(theirs);
  });

  it("is refused after waiting offline, and told once", async () => {
    const t = await start();
    await t.later([rename, value], () => t.edit(theirs));
    expect(tab(t.b)).toEqual(theirs);
    expect(await failures()).toEqual([["Phone", "RowNotFound"]]);
  });

  it.each<[string, Cell[][]]>([
    ["gone", theirs],
    ["left as a lower row", [...theirs, ["phone", "lower"]]],
  ])(
    "is refused at a repeat that was never written: the old name is %s",
    async (_, now) => {
      const t = await start([...TAB, ["phone", "lower"]]);
      vi.mocked(t.b.changeDetails).mockImplementationOnce(async (_c, copy) => {
        await copy?.keep({ renamed: { others: 1, rest: ["+48", "work"] } });
        throw new TrackerError("Offline");
      });
      await t.write(rename);
      await t.later([value], () => t.edit(now));
      expect(tab(t.b)).toEqual(now);
      expect(await failures()).toEqual([["Phone", "RowNotFound"]]);
    },
  );

  it("is done when an earlier try wrote it", async () => {
    const t = await start();
    t.loseAnswer();
    expect((await t.write(rename)).status).toBe("queued");
    await t.write(value);
    expect(tab(t.b)?.[3]).toEqual(["Mobile", "111", "work"]);
    expect(await failures()).toEqual([]);
  });
});

describe("the stored list when the read after the writes fails", () => {
  it.each<[string, DetailChange[], string[][]]>([
    [
      "a removed name that is used again",
      [
        { kind: "remove", name: "Phone", id: "a" },
        { kind: "rename", name: "GitHub", to: "Phone", id: "b" },
        { kind: "add", name: "Site", value: "s", id: "c" },
      ],
      [
        ["Phone", "gh"],
        ["Site", "s"],
      ],
    ],
    [
      "a name passed on along a chain of renames",
      [
        { kind: "rename", name: "Phone", to: "Mobile", id: "a" },
        { kind: "setValue", name: "Mobile", value: "111", follows: "a" },
        { kind: "rename", name: "Mobile", to: "Cell", id: "b", follows: "a" },
        { kind: "rename", name: "GitHub", to: "Mobile", id: "c" },
      ],
      [
        ["Mobile", "gh"],
        ["Cell", "111"],
      ],
    ],
  ])("%s", async (_, changes, want) => {
    const t = await start(TAB.slice(0, 4));
    vi.spyOn(t.b, "load").mockRejectedValue(new TrackerError("Offline"));
    await t.later(changes);
    const list = async () =>
      (await stored())?.details?.map((d) => [d.name, d.value]);
    expect(await list()).toEqual(want);
    await t.svc.ackFailed({ ids: [] });
    expect(await list()).toEqual(want);
  });
});

describe("a change that builds on a refused one", () => {
  const mobile: Cell[] = ["Mobile", "999 precious"];
  const rename = {
    kind: "rename",
    name: "Phone",
    to: "Mobile",
    id: "n",
  } as const;
  const value = {
    kind: "setValue",
    name: "Mobile",
    value: "111",
    follows: "n",
  } as const;

  it("a value typed after the rename goes to the row it was typed in", async () => {
    const t = await start();
    await t.later([rename, value], () => t.edit([...TAB, mobile]));
    expect(tab(t.b)?.[3]).toEqual(["Phone", "111", "work"]);
    expect(tab(t.b)?.at(-1)).toEqual(mobile);
    expect(await failures()).toEqual([["Phone", "Duplicate"]]);
  });

  it("also when it is sent after the refusal, and through a second rename", async () => {
    const t = await start([...TAB, mobile]);
    expect((await t.write(rename)).status).toBe("failed");
    await t.write({
      kind: "rename",
      name: "Mobile",
      to: "GitHub",
      id: "n2",
      follows: "n",
    });
    await t.write({ ...value, name: "GitHub", follows: "n2" });
    expect(tab(t.b)?.[3]).toEqual(["Phone", "111", "work"]);
    expect(tab(t.b)?.[1]).toEqual(TAB[1]);
    await t.write({ kind: "remove", name: "Mobile", follows: "n" });
    expect(tab(t.b)?.map((r) => r[0])).not.toContain("Phone");
    expect(tab(t.b)?.at(-1)).toEqual(mobile);
  });

  it("after a refused add, nothing reaches the row that has the name, and it is told once", async () => {
    const t = await start();
    const add = { kind: "add", name: "Mobile", value: "1", id: "a" } as const;
    await t.later(
      [
        add,
        { ...value, follows: "a" },
        { kind: "rename", name: "Mobile", to: "Cell", id: "n", follows: "a" },
        { ...value, name: "Cell" },
        { kind: "remove", name: "Cell", id: "r", follows: "n" },
      ],
      () => t.edit([...TAB, mobile]),
    );
    expect(tab(t.b)).toEqual([...TAB, mobile]);
    expect(await failures()).toEqual([["Mobile", "Duplicate"]]);
  });
});

describe("a change whose page is gone", () => {
  const gone = { kind: "setValue", name: "Gone", value: "x", id: "g" } as const;

  it("its refusal is recorded, so the next page tells it", async () => {
    const t = await start();
    const answer = t.write(gone);
    t.svc.unattend({ ids: ["g"] });
    expect((await answer).status).toBe("failed");
    await t.svc.ackFailed({ ids: [] });
    expect(await failures()).toEqual([["Gone", "RowNotFound"]]);
  });

  it("with a page waiting for the answer it is not", async () => {
    const t = await start();
    await t.write(gone);
    expect(await failures()).toEqual([]);
  });
});

describe("what is kept", () => {
  const refused = { code: "Duplicate" as const, message: "m" };

  it("holds the newest notes only, and nothing after a disconnect", async () => {
    for (let i = 0; i <= NOTES_CAP; i++)
      await detailNotes.write({ id: `${i}`, refused, name: null });
    const ids = (await detailNotes.all()).map((n) => n.id);
    expect(ids).toHaveLength(NOTES_CAP);
    expect(ids[0]).toBe(`${NOTES_CAP}`);
    expect(ids).not.toContain("0");
    await (await start()).svc.disconnect();
    expect(await detailNotes.all()).toEqual([]);
  });

  it("drops the removed rows at the next browser start, except for a change that waits", async () => {
    const t = await start();
    await t.write({ kind: "remove", name: "Phone", id: "r1" });
    await t.write({ kind: "remove", name: "GitHub", id: "r2" });
    vi.mocked(t.b.changeDetails).mockRejectedValue(new TrackerError("Offline"));
    await t.write({ ...PHONE, follows: "r1" });
    await t.svc.tidyDetailNotes();
    expect((await detailNotes.all()).map((n) => n.id)).toEqual(["r1"]);
  });

  it("ignores what it cannot read", async () => {
    await fakeBrowser.storage.local.set({
      "sh:detail-notes": [null, 1, { id: "a" }, { id: 1, removed: {} }],
    });
    expect(await detailNotes.all()).toEqual([]);
    await fakeBrowser.storage.local.set({ "sh:detail-notes": "junk" });
    expect(await detailNotes.all()).toEqual([]);
  });

  it("the content script's copy has none of it", async () => {
    const t = await start();
    await t.write({ kind: "remove", name: "Phone", id: "r" });
    expect(
      JSON.stringify(await fakeBrowser.storage.session.get(null)),
    ).not.toMatch(/48|Phone/);
  });
});
