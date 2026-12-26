import { describe, expect, it, vi } from "vitest";
import type { callRpc } from "@/service/contract/tracker-rpc";
import { until } from "@@/test/helpers/until";
import type { FailedWrite } from "@/service/contract/snapshot";
import { GIVE_NAME } from "./my-details-rows";
import { createMyDetails } from "./my-details.svelte";

const rpcOf = (fn: (method: string, params: unknown) => unknown) =>
  vi.fn(async (method: string, params: unknown) =>
    fn(method, params),
  ) as unknown as typeof callRpc;

describe("createMyDetails", () => {
  it("loads the sheet's list and keeps the rows while a write is queued", () => {
    const m = createMyDetails(rpcOf(() => null));
    m.sync([{ name: "Phone", value: "1" }], 0);
    expect(m.rows.map((r) => r.name)).toEqual(["Phone"]);
    m.sync([{ name: "Other", value: "" }], 2);
    expect(m.rows.map((r) => r.name)).toEqual(["Phone"]);
    m.sync([{ name: "Other", value: "" }], 0);
    expect(m.rows.map((r) => r.name)).toEqual(["Other"]);
  });

  it("writes the name first, then the value, in order", async () => {
    const calls: string[] = [];
    const m = createMyDetails(
      rpcOf((method) => {
        calls.push(method);
        return { status: "done", result: null };
      }),
    );
    m.sync([{ name: "Phone", value: "1" }], 0);
    const row = m.rows[0];
    if (row === undefined) throw new Error("no row");
    row.name = "Mobile";
    row.value = "2";
    await Promise.all([m.commitName(row.id, true), m.commitValue(row.id)]);
    expect(calls).toEqual(["tracker.renameDetail", "tracker.setDetailValue"]);
    expect(m.rows[0]).toMatchObject({
      name: "Mobile",
      value: "2",
      saved: { name: "Mobile", value: "2" },
    });
  });

  it("offers Undo after a removal and clears it on the next change", async () => {
    const m = createMyDetails(rpcOf(() => ({ status: "done", result: null })));
    m.sync(
      [
        { name: "Phone", value: "1" },
        { name: "Email", value: "" },
      ],
      0,
    );
    const offered = await m.remove(m.rows[1]?.id ?? -1);
    expect(offered).toBe(true);
    expect(m.undo).toEqual({ name: "Email", value: "", after: "Phone" });
    m.addRow();
    expect(m.undo).toBeNull();
  });
});

/**
 * The worker publishes the new list before it answers a write, so the fake sends
 * the snapshot through `sync` first, as `snapshot` would, and then answers.
 */
function harness(
  handler: (
    method: string,
    params: unknown,
    m: ReturnType<typeof createMyDetails>,
  ) => unknown,
) {
  const ref: { m?: ReturnType<typeof createMyDetails> } = {};
  const rpc = vi.fn(async (method: string, params: unknown) =>
    handler(method, params, ref.m as ReturnType<typeof createMyDetails>),
  );
  const m = createMyDetails(rpc as unknown as typeof callRpc);
  ref.m = m;
  return { m, rpc };
}

const done = { status: "done", result: null } as const;
const refused = (code: "Forbidden" | "RowNotFound") => ({
  status: "failed",
  error: { code, message: "Google refused access." },
});
const names = (m: ReturnType<typeof createMyDetails>) =>
  m.rows.map((r) => r.name);

describe("createMyDetails, snapshots that arrive before the answer", () => {
  it("saves a name and a value changed together, when the rename's snapshot comes first", async () => {
    const { m, rpc } = harness((method, _params, m) => {
      if (method === "tracker.renameDetail")
        m.sync([{ name: "Mobile", value: "1" }], 0);
      return done;
    });
    m.sync([{ name: "Phone", value: "1" }], 0);
    const row = m.rows[0];
    if (row === undefined) throw new Error("no row");
    row.name = "Mobile";
    row.value = "NEW";
    await Promise.all([m.commitName(row.id, true), m.commitValue(row.id)]);
    expect(m.rows).toHaveLength(1);
    expect(m.rows[0]).toMatchObject({
      name: "Mobile",
      value: "NEW",
      saved: { name: "Mobile", value: "NEW" },
    });
    expect(rpc).toHaveBeenCalledWith("tracker.setDetailValue", {
      name: "Mobile",
      value: "NEW",
    });
  });

  it("lists a new detail once when its snapshot arrives before the add answers", async () => {
    const { m } = harness((method, _params, m) => {
      if (method === "tracker.addDetail")
        m.sync(
          [
            { name: "Phone", value: "1" },
            { name: "Portfolio", value: "" },
          ],
          0,
        );
      return done;
    });
    m.sync([{ name: "Phone", value: "1" }], 0);
    const id = m.addRow();
    const row = m.rows.find((r) => r.id === id);
    if (row === undefined) throw new Error("no row");
    row.name = "Portfolio";
    await m.commitName(id, false);
    expect(names(m)).toEqual(["Phone", "Portfolio"]);
    expect(m.rows[1]?.saved).toEqual({ name: "Portfolio", value: "" });
  });

  it("shows an undone removal once", async () => {
    const DETAILS = [
      { name: "Phone", value: "1" },
      { name: "Email", value: "a@x.io" },
    ];
    const { m } = harness((method, _params, m) => {
      if (method === "tracker.removeDetail")
        m.sync(
          [DETAILS[0]].filter((d) => d !== undefined),
          0,
        );
      if (method === "tracker.restoreDetail") m.sync(DETAILS, 0);
      return done;
    });
    m.sync(DETAILS, 0);
    const id = m.rows[1]?.id ?? -1;
    expect(await m.remove(id)).toBe(true);
    expect(names(m)).toEqual(["Phone"]);
    await m.restore();
    expect(names(m)).toEqual(["Phone", "Email"]);
    expect(m.rows[1]?.saved).toEqual({ name: "Email", value: "a@x.io" });
  });

  it("keeps a refused removal's row once", async () => {
    const DETAILS = [
      { name: "Phone", value: "1" },
      { name: "Email", value: "" },
    ];
    const { m } = harness((method, _params, m) => {
      if (method === "tracker.removeDetail") {
        m.sync(DETAILS, 0);
        return refused("Forbidden");
      }
      return done;
    });
    m.sync(DETAILS, 0);
    expect(await m.remove(m.rows[1]?.id ?? -1)).toBe(false);
    expect(names(m)).toEqual(["Phone", "Email"]);
    expect(m.undo).toBeNull();
    expect(m.message).toContain("Could not save");
  });

  it("keeps a value typed while the new detail is being saved", async () => {
    let release: (() => void) | undefined;
    const { m } = harness((method) => {
      if (method !== "tracker.addDetail") return done;
      return new Promise((resolve) => {
        release = () => resolve(done);
      });
    });
    m.sync([{ name: "Phone", value: "1" }], 0);
    const id = m.addRow();
    const row = m.rows.find((r) => r.id === id);
    if (row === undefined) throw new Error("no row");
    row.name = "Portfolio";
    const saving = m.commitName(id, false);
    await until(() => expect(release).toBeDefined());
    row.value = "https://x.test";
    release?.();
    await saving;
    expect(m.rows.find((r) => r.id === id)?.value).toBe("https://x.test");
  });

  it("keeps Undo offered when the undo is refused, and shows nothing back", async () => {
    const DETAILS = [
      { name: "Phone", value: "1" },
      { name: "Email", value: "" },
    ];
    const { m } = harness((method) => {
      if (method === "tracker.restoreDetail") return refused("Forbidden");
      return done;
    });
    m.sync(DETAILS, 0);
    await m.remove(m.rows[1]?.id ?? -1);
    await m.restore();
    expect(names(m)).toEqual(["Phone"]);
    expect(m.undo).toEqual({ name: "Email", value: "", after: "Phone" });
  });

  it("names the detail that was in the sheet when a rename finds it gone", async () => {
    const { m } = harness((method) => {
      if (method === "tracker.renameDetail") return refused("RowNotFound");
      if (method === "tracker.refresh") return { details: [] };
      return done;
    });
    m.sync([{ name: "GitHub", value: "gh" }], 0);
    const row = m.rows[0];
    if (row === undefined) throw new Error("no row");
    row.name = "Code";
    await m.commitName(row.id, true);
    expect(m.message).toBe("“GitHub” is no longer in your sheet.");
  });

  it("reports a refused detail write once and acknowledges it", () => {
    const { m, rpc } = harness(() => done);
    const failed = [
      {
        id: "7",
        type: "setDetailValue" as const,
        key: "GitHub",
        company: "",
        name: "GitHub",
        error: {
          code: "Forbidden" as const,
          message: "Google refused access.",
        },
        at: 1,
      },
    ];
    m.sync([{ name: "GitHub", value: "old" }], 0, failed);
    expect(m.message).toContain("Could not save “GitHub”");
    expect(rpc).toHaveBeenCalledWith("tracker.ackFailed", { ids: ["7"] });
    m.sync([{ name: "GitHub", value: "old" }], 0, failed);
    expect(
      rpc.mock.calls.filter(([c]) => c === "tracker.ackFailed"),
    ).toHaveLength(1);
  });

  it("does not write a multi-line value that was not changed", async () => {
    const { m, rpc } = harness(() => done);
    m.sync([{ name: "Addr", value: "l1\nl2" }], 0);
    const row = m.rows[0];
    if (row === undefined) throw new Error("no row");
    await m.commitValue(row.id);
    expect(rpc).not.toHaveBeenCalled();
    expect(m.rows[0]?.value).toBe("l1\nl2");
  });
});

const refusedWrite = (id: string, name: string, at: number): FailedWrite => ({
  id,
  type: "setDetailValue",
  key: name,
  company: "",
  name,
  error: { code: "Forbidden", message: "Google refused access." },
  at,
});

describe("createMyDetails, messages and removals", () => {
  it("does not save a value while its name is refused, and keeps the name's message", async () => {
    const { m, rpc } = harness(() => done);
    m.sync([{ name: "Phone", value: "1" }], 0);
    const id = m.rows[0]?.id ?? -1;
    const row = m.rows[0];
    if (row === undefined) throw new Error("no row");
    row.name = "";
    row.value = "2";
    await m.commitName(id, false);
    await m.commitValue(id);
    expect(rpc.mock.calls.map(([c]) => c)).not.toContain(
      "tracker.setDetailValue",
    );
    expect(m.rows[0]).toMatchObject({ nameError: GIVE_NAME, valueError: "" });
  });

  it("Undo after a removal skips a row whose own removal is still in flight", async () => {
    let answerEmail!: (v: unknown) => void;
    const emailAnswer = new Promise((resolve) => {
      answerEmail = resolve;
    });
    const { m } = harness((method, params) => {
      if (
        method === "tracker.removeDetail" &&
        (params as { name: string }).name === "Email"
      )
        return emailAnswer;
      return done;
    });
    m.sync(
      [
        { name: "Phone", value: "1" },
        { name: "Email", value: "" },
        { name: "Web", value: "w" },
      ],
      0,
    );
    const idOf = (n: string) => m.rows.find((r) => r.name === n)?.id ?? -1;
    const emailRemoval = m.remove(idOf("Email"));
    await m.remove(idOf("Web"));
    expect(m.undo).toEqual({ name: "Web", value: "w", after: "Phone" });
    answerEmail(refused("Forbidden"));
    await emailRemoval;
    expect(names(m)).toEqual(["Phone", "Email"]);
  });

  it("says so when the sheet drops a detail whose typed text was not saved", () => {
    const { m } = harness(() => done);
    m.sync([{ name: "Phone", value: "1" }], 0);
    const row = m.rows[0];
    if (row === undefined) throw new Error("no row");
    row.value = "typed";
    m.sync([], 0);
    expect(m.message).toBe("“Phone” is no longer in your sheet.");
  });

  it("shows every refused detail write not shown yet, oldest first, and acknowledges them all", () => {
    const { m, rpc } = harness(() => done);
    m.sync([{ name: "Phone", value: "1" }], 0, [
      refusedWrite("9", "Email", 5),
      refusedWrite("8", "Phone", 1),
    ]);
    const reason =
      "Google refused access to this spreadsheet. Pick it again, or check that you can edit it.";
    expect(m.message).toBe(
      `Could not save “Phone”: ${reason} Could not save “Email”: ${reason}`,
    );
    expect(rpc).toHaveBeenCalledWith("tracker.ackFailed", { ids: ["8", "9"] });
  });

  it("a refused rename that finds its row gone names the detail by the name the sheet had", () => {
    const { m } = harness(() => done);
    m.sync([{ name: "Phone", value: "1" }], 0, [
      {
        ...refusedWrite("4", "Phone", 1),
        type: "renameDetail",
        error: { code: "RowNotFound", message: "Row not found." },
      },
    ]);
    expect(m.message).toBe("“Phone” is no longer in your sheet.");
  });
});
