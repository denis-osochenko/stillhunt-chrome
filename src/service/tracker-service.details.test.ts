import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { MemoryBackend } from "@/backends/memory";
import type { TrackerBackend } from "@/backends/types";
import type { DetailContext, DetailOp } from "@/backends/ops/detail-ops";
import { TrackerError, unsentError } from "@/errors";
import type { DetailChange } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";
import { must } from "@@/test/helpers/must";
import { until } from "@@/test/helpers/until";
import { toPageSnapshot } from "./contract/page-snapshot";
import { shownDetails } from "./contract/details";
import { WriteQueue } from "./queue";

const HEAD = ["Name", "Value"];
const TOKEN = "11111111-1111-4111-8111-111111111111";
const table = (): Cell[][] => [
  HEAD,
  ["Phone", "007"],
  ["GitHub", "gh"],
  ["Email", "a@b.c"],
];

async function memory(details: Cell[][] = table()): Promise<MemoryBackend> {
  const b = await seeded();
  b.doc = { ...b.doc, tables: { ...b.doc.tables, details } };
  return b;
}

type Fault =
  /** The write reaches the sheet, its answer does not come back. */
  | "lost"
  /** The read before the write fails: nothing was sent. */
  | "offline"
  /** No token: no request at all. */
  | "signedOut"
  /** The worker stops after the write: nothing after it runs. */
  | "stopped";

/** `inner` whose next changes to My details end in the queued faults; loads fail while `down`. */
function faulty(inner: MemoryBackend, faults: Fault[]) {
  const state = { down: false };
  const backend = new Proxy(inner as TrackerBackend, {
    get(target, prop, receiver) {
      if (prop === "load")
        return async () => {
          if (state.down) throw new TrackerError("Offline");
          return inner.load();
        };
      if (prop !== "changeDetails")
        return Reflect.get(target, prop, receiver) as unknown;
      return async (op: DetailOp, ctx: DetailContext) => {
        const fault = faults.shift();
        if (fault === "offline") throw new TrackerError("Offline");
        if (fault === "signedOut") throw unsentError("AuthExpired");
        await inner.changeDetails(op, ctx);
        if (fault === "lost") throw new TrackerError("Offline");
        if (fault === "stopped") await new Promise(() => {});
      };
    },
  });
  return Object.assign(state, { backend });
}

const setValue = (name: string, text: string): DetailChange => ({
  type: "editDetail",
  name,
  field: "value",
  text,
});
const rename = (name: string, text: string): DetailChange => ({
  type: "editDetail",
  name,
  field: "name",
  text,
});
const remove = (name: string, token = TOKEN): DetailChange => ({
  type: "removeDetail",
  name,
  token,
});
const shown = async () => must(shownDetails(must(await stored())));
const names = async () => (await shown()).map((d) => d.name);
const rows = (b: MemoryBackend) => b.doc.tables.details;

beforeEach(() => fakeBrowser.reset());

describe("the snapshot", () => {
  it("carries the details, and the page view neither them nor the waiting changes", async () => {
    const f = faulty(await memory(), ["offline"]);
    const svc = serviceFor(f.backend);
    await svc.load();
    await svc.write(setValue("Phone", "secret-value"));
    const snap = must(await stored());
    expect(snap.details?.[0]).toEqual({ name: "Phone", value: "007" });
    expect(snap.pendingDetails).toMatchObject([
      { change: { type: "editDetail", name: "Phone", text: "secret-value" } },
    ]);
    const page = JSON.stringify(toPageSnapshot(snap));
    const session = JSON.stringify(await fakeBrowser.storage.session.get());
    for (const text of [page, session])
      expect(text).not.toMatch(/secret-value|007|Phone|details/i);
  });

  it("shows a change before its first attempt, and after it while the reload fails", async () => {
    const f = faulty(await memory(), []);
    const svc = serviceFor(f.backend);
    await svc.load();
    f.down = true;
    expect((await svc.write(setValue("Phone", "1"))).status).toBe("done");
    let snap = must(await stored());
    expect(snap.pendingDetails).toMatchObject([{ written: true }]);
    expect(snap.pendingWrites).toBe(0);
    expect(shownDetails(snap)?.[0]?.value).toBe("1");
    f.down = false;
    await svc.load();
    snap = must(await stored());
    expect(snap.pendingDetails).toEqual([]);
    expect(snap.details?.[0]?.value).toBe("1");
  });

  it("keeps the last good details when a load fails", async () => {
    const f = faulty(await memory(), []);
    const svc = serviceFor(f.backend);
    await svc.load();
    f.down = true;
    await svc.load();
    expect((await stored())?.stale).toBe(true);
    expect(await names()).toEqual(["Phone", "GitHub", "Email"]);
  });
});

describe("a write whose answer is lost (my-details HLD §5)", () => {
  const cases: [string, DetailChange, Cell[][]][] = [
    [
      "a name",
      rename("GitHub", "Code"),
      [HEAD, ["Phone", "007"], ["Code", "gh"], ["Email", "a@b.c"]],
    ],
    [
      "a value",
      setValue("GitHub", "x"),
      [HEAD, ["Phone", "007"], ["GitHub", "x"], ["Email", "a@b.c"]],
    ],
    [
      "a new detail",
      { type: "addDetail", name: "Fax", value: "1" },
      [...table(), ["Fax", "1"]],
    ],
    ["a removal", remove("GitHub"), table().filter((r) => r[0] !== "GitHub")],
  ];

  it.each(cases)("%s is written once", async (_, change, want) => {
    const b = await memory();
    const f = faulty(b, ["lost"]);
    const svc = serviceFor(f.backend);
    expect((await svc.write(change)).status).toBe("queued");
    await svc.retry();
    expect(rows(b)).toEqual(want);
    expect(must(await stored()).failed).toEqual([]);
    expect(must(await stored()).pendingWrites).toBe(0);
  });

  it.each(cases)(
    "%s is recognised by the next worker when this one stopped after the write",
    async (_, change, want) => {
      const b = await memory();
      const f = faulty(b, ["stopped"]);
      void serviceFor(f.backend).write(change);
      await until(() => expect(rows(b)).toEqual(want));
      await serviceFor(b).retry();
      expect(rows(b)).toEqual(want);
      expect(must(await stored()).failed).toEqual([]);
    },
  );

  it("a new name is not refused when its first row had a repeat", async () => {
    const b = await memory([...table(), ["github", "second"]]);
    const svc = serviceFor(faulty(b, ["lost"]).backend);
    await svc.write(rename("GitHub", "Code"));
    await svc.write(setValue("Code", "x"));
    expect(rows(b)).toEqual([
      HEAD,
      ["Phone", "007"],
      ["Code", "x"],
      ["Email", "a@b.c"],
      ["github", "second"],
    ]);
    expect(must(await stored()).failed).toEqual([]);
  });

  it("a removal never takes a second row with the same name", async () => {
    const b = await memory([...table(), ["github", "second"]]);
    const svc = serviceFor(faulty(b, ["lost"]).backend);
    await svc.write(remove("GitHub"));
    await svc.retry();
    expect(rows(b)).toEqual([
      HEAD,
      ["Phone", "007"],
      ["Email", "a@b.c"],
      ["github", "second"],
    ]);
  });

  it.each(["offline", "signedOut"] as const)(
    "a try that sent nothing (%s) is not taken for one that did",
    async (fault) => {
      const b = await memory();
      const svc = serviceFor(faulty(b, [fault]).backend);
      await svc.write(rename("GitHub", "Code"));
      // Somebody else renames another way: a "Code" that is not ours.
      b.doc.tables.details = [HEAD, ["Code", "other"]];
      await svc.retry();
      expect(must(await stored()).failed).toMatchObject([
        { type: "detail", key: "GitHub", error: { code: "RowNotFound" } },
      ]);
    },
  );
});

describe("Undo of a removal (my-details HLD D5)", () => {
  const undo = { token: TOKEN };

  it("puts the whole row back", async () => {
    const b = await memory([
      [...HEAD, "Note"],
      ["Phone", "007", "a"],
      ["GitHub", "gh", "mine"],
      ["Email", "", "b"],
    ]);
    const before = structuredClone(rows(b));
    const svc = serviceFor(b);
    await svc.write(remove("GitHub"));
    expect(await names()).toEqual(["Phone", "Email"]);
    expect((await svc.undoRemoveDetail(undo)).status).toBe("done");
    expect(rows(b)).toEqual(before);
    expect(await names()).toEqual(["Phone", "GitHub", "Email"]);
    // A second click finds it there.
    expect((await svc.undoRemoveDetail(undo)).status).toBe("done");
    expect(rows(b)).toEqual(before);
  });

  it("takes a removal that was never sent out of the queue", async () => {
    const b = await memory();
    const f = faulty(b, ["offline"]);
    const svc = serviceFor(f.backend);
    await svc.load();
    await svc.write(remove("GitHub"));
    expect(await names()).toEqual(["Phone", "Email"]);
    expect((await svc.undoRemoveDetail(undo)).status).toBe("done");
    expect(await names()).toEqual(["Phone", "GitHub", "Email"]);
    await svc.retry();
    expect(rows(b)).toEqual(table());
  });

  it("writes the row back after a removal whose answer was lost", async () => {
    const b = await memory();
    const svc = serviceFor(faulty(b, ["lost"]).backend);
    expect((await svc.write(remove("GitHub"))).status).toBe("queued");
    expect((await svc.undoRemoveDetail(undo)).status).toBe("done");
    expect(rows(b)).toEqual(table());
    expect(await new WriteQueue({ now: () => 0 }).load()).toEqual([]);
  });

  it("shows the row at once and writes it later when Undo cannot reach Google", async () => {
    const b = await memory();
    const f = faulty(b, []);
    const svc = serviceFor(f.backend);
    await svc.write(remove("GitHub"));
    const g = faulty(b, ["offline"]);
    const next = serviceFor(g.backend);
    expect((await next.undoRemoveDetail(undo)).status).toBe("queued");
    expect(await names()).toEqual(["Phone", "GitHub", "Email"]);
    expect(JSON.stringify((await stored())?.pendingDetails)).not.toContain(
      "header",
    );
    await next.retry();
    expect(rows(b)).toEqual(table());
  });

  it("is written once when its own answer is lost", async () => {
    const b = await memory();
    const svc = serviceFor(faulty(b, []).backend);
    await svc.write(remove("GitHub"));
    const next = serviceFor(faulty(b, ["lost"]).backend);
    expect((await next.undoRemoveDetail(undo)).status).toBe("queued");
    await next.retry();
    expect(rows(b)).toEqual(table());
  });

  it("refuses to overwrite a detail added under that name meanwhile", async () => {
    const b = await memory();
    const svc = serviceFor(b);
    await svc.write(remove("GitHub"));
    await svc.write({ type: "addDetail", name: "github", value: "new" });
    expect(await svc.undoRemoveDetail(undo)).toMatchObject({
      status: "failed",
      error: { code: "Duplicate" },
    });
    expect(rows(b)?.at(-1)).toEqual(["github", "new"]);
  });

  it("fails for a removal nothing is known of, and after a disconnect", async () => {
    const svc = serviceFor(await memory());
    expect((await svc.undoRemoveDetail(undo)).status).toBe("failed");
    await svc.write(remove("GitHub"));
    await svc.disconnect();
    expect(await fakeBrowser.storage.local.get("sh:removed")).toEqual({});
    expect((await svc.undoRemoveDetail(undo)).status).toBe("failed");
  });
});

describe("changes one after another", () => {
  it("wait for each other and run in order", async () => {
    const b = await memory();
    const svc = serviceFor(faulty(b, ["offline"]).backend);
    await svc.load();
    const out = await Promise.all([
      svc.write(rename("GitHub", "Code")),
      svc.write(setValue("Code", "1")),
      svc.write(remove("Phone")),
    ]);
    expect(out.map((o) => o.status)).toEqual(["queued", "queued", "queued"]);
    expect(await shown()).toEqual([
      { name: "Code", value: "1" },
      { name: "Email", value: "a@b.c" },
    ]);
    await svc.retry();
    expect(rows(b)).toEqual([HEAD, ["Code", "1"], ["Email", "a@b.c"]]);
  });

  describe("behind one that is refused", () => {
    const fax: DetailChange = { type: "addDetail", name: "Fax", value: "1" };
    /** Queues the changes offline, lets the sheet change, then runs them. */
    async function later(changes: DetailChange[], sheet: Cell[][]) {
      const b = await memory();
      const faults = changes.map((): Fault => "offline");
      const svc = serviceFor(faulty(b, faults).backend);
      await svc.load();
      for (const c of changes) await svc.write(c);
      b.doc.tables.details = structuredClone(sheet);
      await svc.retry();
      const { failed, pendingWrites } = must(await stored());
      expect(pendingWrites).toBe(0);
      return { b, failed: (failed ?? []).map((f) => f.key) };
    }

    it("a value stays with the detail whose new name was taken", async () => {
      const { b, failed } = await later(
        [rename("GitHub", "GitLab"), setValue("GitLab", "mine")],
        [...table(), ["GitLab", "theirs"]],
      );
      expect(rows(b)).toEqual([
        HEAD,
        ["Phone", "007"],
        ["GitHub", "mine"],
        ["Email", "a@b.c"],
        ["GitLab", "theirs"],
      ]);
      expect(failed).toEqual(["GitHub"]);
    });

    it("a removal never takes the row that was there before a refused add", async () => {
      const sheet = [...table(), ["Fax", "theirs"]];
      const { b, failed } = await later(
        [fax, rename("Fax", "Work fax"), remove("Work fax")],
        sheet,
      );
      expect(rows(b)).toEqual(sheet);
      expect(failed).toEqual(["Work fax", "Fax", "Fax"]);
    });

    it("a change to another detail of the sheet still runs", async () => {
      const { b, failed } = await later(
        [fax, setValue("Fax", "2"), setValue("Phone", "1")],
        [HEAD, ["Phone", "007"], ["Fax", "theirs"]],
      );
      expect(rows(b)).toEqual([HEAD, ["Phone", "1"], ["Fax", "theirs"]]);
      expect(failed).toEqual(["Fax", "Fax"]);
    });
  });

  it("a refusal is kept until the section says it has shown it: the page may be gone", async () => {
    const b = await memory();
    const svc = serviceFor(b);
    const { id } = (await svc.write(setValue("Fax", "1"))) as { id: string };
    expect(must(await stored()).failed).toMatchObject([
      { id, type: "detail", key: "Fax", error: { code: "RowNotFound" } },
    ]);
    await svc.ackFailed({ ids: [id] });
    expect(must(await stored()).failed).toEqual([]);
  });

  it("so is a refused Undo", async () => {
    const b = await memory();
    const svc = serviceFor(b);
    await svc.write(remove("GitHub"));
    b.doc.tables.details = [HEAD, ["GitHub", "theirs"]];
    const out = await svc.undoRemoveDetail({ token: TOKEN });
    expect(out).toMatchObject({ status: "failed" });
    expect(must(await stored()).failed).toMatchObject([
      { id: (out as { id: string }).id, key: "GitHub" },
    ]);
  });

  it("a refusal after the page stopped waiting is kept for the section", async () => {
    const b = await memory();
    const svc = serviceFor(faulty(b, ["offline"]).backend);
    await svc.write(setValue("GitHub", "1"));
    b.doc.tables.details = [HEAD, ["Phone", "007"]];
    await svc.retry();
    const snap = must(await stored());
    expect(snap.failed).toMatchObject([
      {
        type: "detail",
        key: "GitHub",
        company: "GitHub",
        error: { message: "“GitHub” is no longer in your sheet." },
      },
    ]);
    expect(await names()).toEqual(["Phone"]);
  });
});
