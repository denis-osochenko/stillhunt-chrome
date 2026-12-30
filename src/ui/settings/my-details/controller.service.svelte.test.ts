// @vitest-environment happy-dom
/** The section over the real worker service: whatever the user does and however Google fails, both end with one list. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import type { MemoryBackend } from "@/backends/memory";
import type { DetailRequest } from "@/service/contract/tracker-rpc";
import { onSnapshot } from "@/service/contract/snapshot";
import { parseDetails } from "@/tracker/details";
import { make, settled } from "@@/test/helpers/details-controller";
import { must } from "@@/test/helpers/must";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";
import { isKept } from "./detail-rows";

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

/** A service that gets no further than its next step with the sheet once it is stopped. */
function workerOver(b: MemoryBackend) {
  let stopped = false;
  const backend = new Proxy(b, {
    get(target, key) {
      const v: unknown = Reflect.get(target, key);
      if (typeof v !== "function") return v;
      return (...args: unknown[]): unknown =>
        stopped ? new Promise(() => {}) : Reflect.apply(v, target, args);
    },
  });
  return { svc: serviceFor(backend), stop: () => (stopped = true) };
}

async function open() {
  await fakeBrowser.storage.local.clear();
  const b = await seeded();
  b.doc = { ...b.doc, tables: { ...b.doc.tables, details: START } };
  let worker = workerOver(b);
  let svc = worker.svc;
  await svc.load();
  const snap = must(await stored());
  const t = make(must(snap.details));
  let stopped!: () => void;
  let died!: Promise<never>;
  const started = () => {
    died = new Promise((_, no) => (stopped = () => no(new Error("closed"))));
    died.catch(() => {});
  };
  started();
  const answer = async (method: string, p: unknown) => {
    if (method === "tracker.load") return svc.load();
    if (method === "tracker.undoRemoval")
      return svc.undoRemoval(p as { id: string });
    if (method === "tracker.ackFailed")
      return svc.ackFailed(p as { ids: string[] });
    const { change, id } = p as DetailRequest;
    return svc.write({ type: "changeDetail", change }, { id });
  };
  t.worker.rpc.mockImplementation(((method: string, p: unknown) =>
    Promise.race([answer(method, p), died])) as never);
  return {
    ...t,
    b,
    snap,
    /** Lets Google answer everything and the page see it, also what goes out only then. */
    async end() {
      for (let round = 0; round < 4; round++) {
        for (let i = 0; i < 40; i++) await settled();
        do await svc.retry();
        while (must(await stored()).pendingWrites > 0);
        await this.show();
      }
    },
    /** The page gets the stored copy. */
    async show() {
      t.push({ ...snap, ...must(await stored()) });
      for (let i = 0; i < 10; i++) await settled();
    },
    /** The page reads the sheet again. */
    async read() {
      await svc.load();
      await this.show();
    },
    /** Chrome stops the worker: calls under way are never answered, a new worker takes over. */
    async restart() {
      worker.stop();
      for (let i = 0; i < 20; i++) await settled();
      worker = workerOver(b);
      svc = worker.svc;
      stopped();
      started();
    },
    /** Somebody else adds a detail. */
    addTheirs(name: string, value: string) {
      const details = [...must(b.doc.tables.details), [name, value]];
      b.doc = { ...b.doc, tables: { ...b.doc.tables, details } };
    },
    /** The rows that are in the sheet. */
    saved: () =>
      t.ctl.rows.flatMap((r) =>
        r.saved === null ? [] : [[r.saved.name, r.saved.value]],
      ),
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
  t.edit(id, "name", "Site", "row");
  for (let i = 0; i < 10; i++) await settled();
  const theirs = [...START, ["Site", "theirs"]];
  t.b.doc = { ...t.b.doc, tables: { ...t.b.doc.tables, details: theirs } };
  t.edit(id, "value", "mine");
  await t.end();
  // Theirs is a row of its own; ours stays with its text and says why.
  expect(t.list().slice(-2)).toEqual([
    ["Site", "theirs"],
    ["Site", "mine"],
  ]);
  expect(t.ctl.rows.at(-1)).toMatchObject({ id, saved: null, wrong: "name" });
  expect(t.b.doc.tables.details).toEqual(theirs);
});

describe("a change made in the moment a waiting name is refused", () => {
  /** Row Site waits for its name, which somebody else's row has got meanwhile; its refusal is on the way to the page. */
  async function refusing(kind: "rename" | "add") {
    const t = await open();
    fail(t.b, false);
    const id = kind === "add" ? t.add() : t.row("Phone").id;
    t.edit(id, "name", "Site", "row");
    for (let i = 0; i < 10; i++) await settled();
    t.push({ ...t.snap, ...must(await stored()) });
    const theirs = [...START, ["Site", "theirs"]];
    t.b.doc = { ...t.b.doc, tables: { ...t.b.doc.tables, details: theirs } };
    // The next save writes, then reads the tracker for a while.
    const load = t.b.load.bind(t.b);
    let go = () => {};
    vi.spyOn(t.b, "load").mockImplementationOnce(async () => {
      await new Promise<void>((done) => (go = done));
      return load();
    });
    t.edit(t.row("Email").id, "value", "new");
    for (let i = 0; i < 10; i++) await settled();
    t.push({ ...t.snap, ...must(await stored()) });
    return { ...t, id, go: () => go() };
  }
  const values = (t: { b: MemoryBackend }, name: string) =>
    must(t.b.doc.tables.details)
      .filter((r) => r[0] === name)
      .map((r) => r[1]);

  it.each(["rename", "add"] as const)(
    "a value after a refused %s spares the other row",
    async (kind) => {
      const t = await refusing(kind);
      t.edit(t.id, "value", "mine");
      t.go();
      await t.end();
      expect(values(t, "Site")).toEqual(["theirs"]);
      expect(values(t, "Phone")).toEqual([kind === "add" ? "+48" : "mine"]);
      expect(t.saved()).toEqual(t.sheet());
    },
  );

  it.each(["rename", "add"] as const)(
    "a Remove after a refused %s spares the other row",
    async (kind) => {
      const t = await refusing(kind);
      t.ctl.remove(t.id);
      t.go();
      await t.end();
      expect(values(t, "Site")).toEqual(["theirs"]);
      expect(values(t, "Phone")).toEqual(kind === "add" ? ["+48"] : []);
      expect(t.list()).toEqual(t.sheet());
    },
  );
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
        if (act === 0) t.edit(t.add(), "name", `New ${step}`, "row");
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

describe("Google made the change and its answer was lost", () => {
  /** The name change is made, and waits in the queue as if it were not. */
  async function made(act: "add" | "rename" | "undo") {
    const t = await open();
    if (act === "undo") {
      t.ctl.remove(t.row("Phone").id);
      for (let i = 0; i < 10; i++) await settled();
    }
    fail(t.b, true);
    if (act === "undo") t.ctl.undo();
    else {
      const id = act === "add" ? t.add() : t.row("Phone").id;
      if (act === "add") t.ctl.type(id, "value", "mine");
      t.edit(id, "name", "Site", "row");
    }
    for (let i = 0; i < 20; i++) await settled();
    await t.show();
    const name = act === "undo" ? "Phone" : "Site";
    expect(t.sheet().filter(([n]) => n === name)).toHaveLength(1);
    return { ...t, name };
  }

  it.each(["add", "rename", "undo"] as const)(
    "%s: the row is on screen once",
    async (act) => {
      const t = await made(act);
      expect(t.list()).toEqual(t.sheet());
    },
  );

  it("the last value typed is the one in the sheet", async () => {
    const t = await made("add");
    t.edit(t.row("Site").id, "value", "older");
    await t.show();
    t.edit(t.row("Site").id, "value", "newer");
    await t.end();
    expect(t.sheet().at(-1)).toEqual(["Site", "newer"]);
    expect(t.list()).toEqual(t.sheet());
  });
});

describe("what was typed while the name was saved, then Remove and Undo", () => {
  const settle = async () => {
    for (let i = 0; i < 40; i++) await settled();
  };

  it.each<[string, string[]]>([
    ["a value", ["Mobile", "+49"]],
    ["a second name", ["Cell", "+48"]],
    ["both", ["Cell", "+49"]],
  ])("a renamed row comes back with %s", async (_, row) => {
    const t = await open();
    const { id } = t.row("Phone");
    t.edit(id, "name", "Mobile");
    if (row[1] !== "+48") t.edit(id, "value", must(row[1]));
    if (row[0] !== "Mobile") t.edit(id, "name", must(row[0]));
    t.ctl.remove(id);
    await settle();
    expect(t.sheet()).toHaveLength(2);
    expect(t.ctl.status).toBe(`${row[0]} removed.`);
    t.ctl.undo();
    await settle();
    expect(t.sheet().at(-1)).toEqual(row);
    expect(t.list().at(-1)).toEqual(row);
  });

  it("a new row comes back with its value, also after a time offline", async () => {
    const t = await open();
    fail(t.b, false);
    const id = t.add();
    t.edit(id, "name", "Site", "enter");
    t.edit(id, "value", "mine");
    t.ctl.remove(id);
    await t.end();
    expect(t.sheet()).toHaveLength(3);
    t.ctl.undo();
    await settle();
    expect(t.sheet().at(-1)).toEqual(["Site", "mine"]);
  });

  it("a second name that is taken does not keep the row", async () => {
    const t = await open();
    const { id } = t.row("Phone");
    t.edit(id, "name", "Mobile");
    t.addTheirs("Cell", "theirs");
    t.edit(id, "name", "Cell");
    t.ctl.remove(id);
    await t.end();
    expect(t.sheet().map(([name]) => name)).toEqual([
      "Full name",
      "Email",
      "Cell",
    ]);
  });
});

describe("a Remove that waited for the name", () => {
  const theirs = (t: Awaited<ReturnType<typeof open>>, name: string) => {
    const details = must(t.b.doc.tables.details).map((r) =>
      r[0] === name ? [name, "theirs"] : r,
    );
    t.b.doc = { ...t.b.doc, tables: { ...t.b.doc.tables, details } };
  };

  it("spares a renamed row whose value somebody changed meanwhile", async () => {
    const t = await open();
    fail(t.b, false);
    const { id } = t.row("Phone");
    t.edit(id, "name", "Mobile");
    for (let i = 0; i < 40; i++) await settled();
    t.ctl.remove(id);
    theirs(t, "Phone");
    await t.end();
    expect(t.sheet().at(-1)).toEqual(["Mobile", "theirs"]);
    expect(t.list()).toEqual(t.sheet());
    expect(t.ctl.status).toContain(
      "“Mobile” has another value now, so it was not removed.",
    );
  });

  it("spares a new detail whose value somebody changed meanwhile", async () => {
    const t = await open();
    const run = t.b.changeDetail.bind(t.b);
    vi.spyOn(t.b, "changeDetail").mockImplementationOnce(async (...args) => {
      const done = await run(...args);
      theirs(t, "Site");
      return done;
    });
    const id = t.add();
    t.edit(id, "name", "Site");
    t.edit(id, "value", "mine", "enter");
    t.ctl.remove(id);
    await t.end();
    expect(t.sheet().at(-1)).toEqual(["Site", "theirs"]);
    expect(t.list()).toEqual(t.sheet());
  });

  it("counts a value typed before the Remove as the one the user saw", async () => {
    const t = await open();
    fail(t.b, false);
    const { id } = t.row("Phone");
    t.edit(id, "value", "+1");
    t.edit(id, "name", "Mobile");
    t.edit(id, "value", "+49");
    t.ctl.remove(id);
    await t.end();
    expect(t.sheet()).toHaveLength(2);
  });
});

it("a Remove right behind a saved value that then has to wait is made", async () => {
  const t = await open();
  t.edit(t.row("Phone").id, "value", "+49");
  t.ctl.remove(t.row("Phone").id);
  const run = t.b.changeDetail.bind(t.b);
  vi.spyOn(t.b, "changeDetail")
    .mockImplementationOnce(run)
    .mockRejectedValueOnce(new TrackerError("Offline", "x"));
  await t.end();
  expect(t.sheet()).toHaveLength(2);
});

describe("somebody else has a row of the same name", () => {
  const wait = async () => {
    for (let i = 0; i < 10; i++) await settled();
  };
  const theirs = (t: { sheet: () => string[][] }) =>
    t.sheet().filter(([, v]) => v === "theirs");

  /** Phone is being renamed to Mobile, which waits; their Mobile is in the list too. */
  async function bothShown() {
    const t = await open();
    fail(t.b, false);
    const { id } = t.row("Phone");
    t.edit(id, "name", "Mobile");
    await wait();
    t.addTheirs("Mobile", "theirs");
    const pending = must(await stored());
    t.push({
      ...t.snap,
      ...pending,
      details: [...must(pending.details), { name: "Mobile", value: "theirs" }],
    });
    const other = must(t.ctl.rows.find((r) => r.value === "theirs"));
    return { ...t, id, other: other.id };
  }

  it("both rows are on screen, each with its own value", async () => {
    const t = await bothShown();
    expect(t.other).not.toBe(t.id);
    expect(t.ctl.rows.find((r) => r.id === t.id)).toMatchObject({
      name: "Mobile",
      value: "+48",
      saved: { name: "Phone" },
    });
  });

  it("a value typed in one of them goes to that one", async () => {
    const t = await bothShown();
    t.edit(t.id, "value", "ours");
    t.edit(t.other, "value", "changed");
    await t.end();
    expect(t.sheet().slice(2)).toEqual([
      ["Phone", "ours"],
      ["Mobile", "changed"],
    ]);
  });

  it("text that is being typed stays where it is typed", async () => {
    const t = await bothShown();
    t.ctl.type(t.id, "value", "half");
    t.ctl.type(t.other, "value", "a val");
    await t.end();
    expect(t.ctl.rows.map((r) => [r.saved?.name, r.value]).slice(2)).toEqual([
      ["Phone", "half"],
      ["Mobile", "a val"],
    ]);
  });

  it("Remove takes the one that was clicked", async () => {
    const t = await bothShown();
    t.ctl.remove(t.other);
    await t.end();
    expect(t.sheet().map(([n]) => n)).toEqual(["Full name", "Email", "Phone"]);
  });

  it("a second new name for a refused new detail leaves theirs alone", async () => {
    const t = await open();
    fail(t.b, false);
    const id = t.add();
    t.edit(id, "name", "Site", "row");
    await wait();
    t.addTheirs("Site", "theirs");
    t.edit(id, "name", "Blog", "row");
    await t.end();
    expect(theirs(t)).toEqual([["Site", "theirs"]]);
    expect(t.sheet().at(-1)).toEqual(["Blog", ""]);
    t.edit(t.row("Blog").id, "value", "b");
    await t.end();
    expect(t.sheet().at(-1)).toEqual(["Blog", "b"]);
  });

  it.each(["value", "remove"] as const)(
    "a %s after a refused Undo leaves theirs alone",
    async (act) => {
      const t = await open();
      t.ctl.remove(t.row("Phone").id);
      await wait();
      fail(t.b, false);
      t.ctl.undo();
      await wait();
      await t.show();
      const { id } = t.row("Phone");
      t.addTheirs("Phone", "theirs");
      if (act === "value") t.edit(id, "value", "ours");
      else t.ctl.remove(id);
      await t.end();
      expect(theirs(t)).toEqual([["Phone", "theirs"]]);
      expect(t.ctl.status).toContain("already in the list");
    },
  );

  it("a worker that stops after it refused the rename has it on record", async () => {
    const t = await open();
    t.addTheirs("Mobile", "theirs");
    const load = t.b.load.bind(t.b);
    let reading = false;
    vi.spyOn(t.b, "load").mockImplementationOnce(() => {
      reading = true;
      return new Promise(() => {});
    });
    const { id } = t.row("Phone");
    t.edit(id, "name", "Mobile");
    t.edit(id, "value", "ours");
    for (let i = 0; i < 40 && !reading; i++) await settled();
    expect(reading).toBe(true);
    vi.spyOn(t.b, "load").mockImplementation(load);
    await t.restart();
    await t.end();
    expect(theirs(t)).toEqual([["Mobile", "theirs"]]);
    expect(t.sheet()[2]).toEqual(["Phone", "ours"]);
    expect(t.ctl.rows.find((r) => r.id === id)).toMatchObject({
      name: "Mobile",
      wrong: "name",
    });
  });

  it("nothing kept is sent when nobody knows how the rename ended", async () => {
    const t = await open();
    fail(t.b, false);
    const { id } = t.row("Phone");
    t.edit(id, "name", "Mobile");
    await wait();
    await t.show();
    t.edit(id, "value", "ours");
    const before = t.requests().length;
    const now = must(await stored());
    t.push({
      ...t.snap,
      ...now,
      pendingDetails: [],
      endedNames: [],
      details: [...must(now.details), { name: "Mobile", value: "theirs" }],
    });
    await wait();
    expect(t.requests()).toHaveLength(before);
    expect(t.ctl.rows.find((r) => r.id === id)).toMatchObject({
      name: "Mobile",
      value: "ours",
      saved: { name: "Phone" },
      naming: null,
    });
  });

  it.each(Array.from({ length: 60 }, (_, i) => i + 100))(
    "no order of actions changes a row the user did not touch (%i)",
    async (seed) => {
      const t = await open();
      const roll = dice(seed);
      const NAMES = ["Phone", "Mobile", "Site", "Email"];
      // As in the browser, the page gets every copy that is stored.
      onSnapshot((s) => t.push({ ...t.snap, ...s }));
      /** Rows of somebody else, by value; a touched one is the user's to change. */
      const alone = new Set<string>();
      const touch = (r: { value: string; saved: { value: string } | null }) => {
        alone.delete(r.saved?.value ?? "");
      };
      for (let step = 0; step < 12; step++) {
        if (roll(3) === 0) fail(t.b, roll(2) === 0);
        const row = t.ctl.rows[roll(Math.max(1, t.ctl.rows.length))];
        const name = must(NAMES[roll(NAMES.length)]);
        const act = roll(9);
        if (act === 0) {
          const id = t.add();
          t.ctl.type(id, "name", name);
          t.edit(id, "value", `new ${step}`, "row");
        } else if (act <= 2 && !t.sheet().some(([n]) => n === name)) {
          t.addTheirs(name, `theirs ${step}`);
          alone.add(`theirs ${step}`);
        } else if (act === 3) t.ctl.undo();
        else if (act === 4 && roll(2) === 0) await t.restart();
        else if (row !== undefined) {
          touch(row);
          if (act === 5) t.edit(row.id, "name", name, "row");
          else if (act <= 7) t.edit(row.id, "value", `v${step}`, "row");
          else t.ctl.remove(row.id);
        }
        for (let i = roll(5); i > 0; i--) await settled();
      }
      await t.end();
      await t.read();
      const values = t.sheet().map(([, v]) => v);
      for (const v of alone) expect(values).toContain(v);
      expect(t.saved()).toEqual(t.sheet());
      expect(t.ctl.rows.filter(isKept)).toEqual([]);
    },
  );
});
