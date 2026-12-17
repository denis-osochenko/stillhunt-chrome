import { describe, expect, it } from "vitest";
import { rowKey } from "../tracker/keys";
import { runBackendContract } from "../../test/contracts/backend";
import { TrackerError } from "../errors";
import { MemoryBackend } from "./memory";
import { runOp } from "./types";

runBackendContract("memory", async (seed) => {
  const backend = new MemoryBackend(
    {
      tables: {
        main: structuredClone(seed.tables.main),
        statuses: structuredClone(seed.tables.statuses ?? []),
        settings: structuredClone(seed.tables.settings ?? []),
        categories: structuredClone(seed.tables.categories ?? []),
      },
      rules: [
        ...(seed.userRules ?? []).map((spec) => ({ ours: false, spec })),
        ...(seed.ourRules ?? []).map((spec) => ({ ours: true, spec })),
      ],
    },
    { today: () => seed.today },
  );
  return {
    backend,
    read: async () => structuredClone(backend.doc.tables),
    readRules: async () => ({
      ours: backend.doc.rules.filter((r) => r.ours).length,
      user: backend.doc.rules.filter((r) => !r.ours).map((r) => String(r.spec)),
    }),
  };
});

describe("MemoryBackend", () => {
  it("failNext makes the next call of any method throw once", async () => {
    const b = new MemoryBackend();
    await b.ensureSchema();
    b.failNext("Offline");
    const err = await b
      .insertRow({ company: "A", title: "B" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(TrackerError);
    expect((err as TrackerError).code).toBe("Offline");
    expect((await b.load()).rows).toEqual([]);
    await b.insertRow({ company: "A", title: "B" });
    b.failNext("RateLimited");
    await expect(b.load()).rejects.toMatchObject({ code: "RateLimited" });
    expect((await b.load()).rows).toHaveLength(1);
  });

  it("today defaults to the local date", async () => {
    const b = new MemoryBackend();
    await b.ensureSchema();
    await b.insertRow({ company: "A", title: "B", status: "Saved" });
    const before = new Date();
    const res = await b.setStatus(
      { key: rowKey("A", "B"), rowNumber: 2 },
      "Applied",
      ["Saved"],
    );
    const pad = (n: number) => String(n).padStart(2, "0");
    const today = `${before.getFullYear()}-${pad(before.getMonth() + 1)}-${pad(before.getDate())}`;
    expect(res.transition.updatedOn).toBe(today);
  });
});

describe("runOp", () => {
  it("dispatches every WriteOp to the matching method", async () => {
    const b = new MemoryBackend();
    await b.ensureSchema();
    const ref = await runOp(b, {
      type: "insertRow",
      fields: { company: "A", title: "B", status: "Saved" },
    });
    expect(ref).toEqual({ key: rowKey("A", "B"), rowNumber: 2 });
    const res = await runOp(b, {
      type: "setStatus",
      ref: { key: rowKey("A", "B"), rowNumber: 2 },
      label: "Applied",
      expected: ["Saved"],
    });
    expect(res).toMatchObject({ transition: { newCell: "Applied" } });
    await runOp(b, {
      type: "updateCells",
      ref: { key: rowKey("A", "B"), rowNumber: 2 },
      changes: { Notes: "n" },
      expected: {},
    });
    await runOp(b, { type: "setStatusMode", mode: "history" });
    await runOp(b, {
      type: "addLabels",
      defs: [{ label: "Custom", category: "Offer" }],
    });
    await runOp(b, { type: "setSetting", key: "freshHours", value: "24" });
    const { schema, rows } = await b.load();
    expect(schema.settings?.freshHours).toBe("24");
    expect(rows[0]?.notes).toBe("n");
    expect(schema.statusMode).toBe("history");
    expect(schema.labels.some((l) => l.label === "Custom")).toBe(true);
  });
});
