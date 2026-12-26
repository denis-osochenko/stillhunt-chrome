import { describe, expect, it, vi } from "vitest";
import type { callRpc } from "@/service/contract/tracker-rpc";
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
