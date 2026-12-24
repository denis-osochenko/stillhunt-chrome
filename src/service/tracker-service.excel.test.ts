/**
 * The service over the Excel-file backend (PRD §5): a change saves at once or
 * fails and is never queued; a load always reads the file, never a stored copy.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import type { TrackerBackend } from "@/backends/types";
import { TrackerService } from "./tracker-service";
import { chromeStores } from "./stores";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { must } from "@@/test/helpers/must";
import { seeded, stored } from "@@/test/helpers/tracker-service";

const CONFIG = {
  type: "excel-file" as const,
  id: "id1",
  name: "Job tracker.xlsx",
};

/** A service whose stored tracker is the Excel file `id1`, over `backend`. */
async function excelService(
  backend: TrackerBackend,
  access: "edit" | "read-only" = "edit",
): Promise<TrackerService> {
  const stores = chromeStores();
  await stores.config.write(CONFIG);
  await stores.access.write("excel-file:id1", access, 1000);
  return new TrackerService({
    backends: fixedFactory({
      backend,
      kind: "excel-file",
      config: CONFIG,
      source: { name: CONFIG.name ?? "", id: "id1" },
    }),
    now: () => 1000,
  });
}

describe("TrackerService over the Excel file", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("inspect passes the backend type to the factory", async () => {
    const factory = { ...fixedFactory(null), inspect: vi.fn() };
    const service = new TrackerService({
      backends: factory,
      now: () => 0,
    });
    await service.inspect({
      fileId: "11111111-2222-4333-8444-555555555555",
      type: "excel-file",
    });
    expect(factory.inspect).toHaveBeenCalledWith(
      "excel-file",
      "11111111-2222-4333-8444-555555555555",
    );
  });

  it("saves a change at once, in order, and never queues it (PRD §5, M6, M10)", async () => {
    const b = await seeded();
    const service = await excelService(b);
    const first = await service.write({
      type: "insertRow",
      fields: { company: "Acme", title: "Engineer" },
    });
    expect(first.status).toBe("done");
    const second = await service.write({
      type: "insertRow",
      fields: { company: "Globex", title: "Designer" },
    });
    expect(second.status).toBe("done");
    // No queue entry was ever persisted.
    const snap = await stored();
    expect(snap?.pendingWrites).toBe(0);
    expect(snap?.rows.map((r) => r.company).sort()).toEqual(["Acme", "Globex"]);
  });

  it("a failed save leaves the file as it was and reports the error (M12)", async () => {
    const b = await seeded();
    const spy = vi
      .spyOn(b, "insertRow")
      .mockRejectedValue(new TrackerError("ReadOnly", "no"));
    const service = await excelService(b);
    await service.load(); // a snapshot exists: the failed save must not queue anything
    const before = await stored();
    const outcome = await service.write({
      type: "insertRow",
      fields: { company: "Acme", title: "Engineer" },
    });
    expect(outcome.status).toBe("failed");
    expect(must("error" in outcome ? outcome.error : undefined).code).toBe(
      "ReadOnly",
    );
    expect(spy).toHaveBeenCalledTimes(1);
    const snap = await stored();
    expect(snap?.pendingWrites).toBe(0);
    // PRD §7.2: the refused write puts the copy in the file's problem state,
    // keeping the last good copy until a read succeeds again.
    expect(snap?.readOnly).toBe(true);
    expect(snap?.stale).toBe(true);
    expect(snap?.error).toMatchObject({ code: "ReadOnly" });
    expect(snap?.rows).toEqual(before?.rows);
  });

  it("a failed save that is not a file problem leaves the snapshot alone (PRD §7.2)", async () => {
    const b = await seeded();
    vi.spyOn(b, "insertRow").mockRejectedValue(
      new TrackerError("SchemaInvalid", "duplicate row"),
    );
    const service = await excelService(b);
    await service.load();
    const before = await stored();
    const outcome = await service.write({
      type: "insertRow",
      fields: { company: "Acme", title: "Engineer" },
    });
    expect(outcome.status).toBe("failed");
    expect(await stored()).toEqual(before);
  });

  it("a refused cosmetic write shows the file's problem state (PRD §7.2)", async () => {
    const b = await seeded();
    const real = await b.load();
    vi.spyOn(b, "load").mockResolvedValue({
      ...real,
      writeError: {
        code: "ReadOnly",
        message: 'Can\'t use "Job tracker.xlsx": another program is using it.',
        reason: "another program is using it",
      },
    });
    const service = await excelService(b);
    const snap = await service.load();
    expect(snap.readOnly).toBe(true);
    expect(snap.error).toMatchObject({ code: "ReadOnly" });
    expect(snap.stale).toBe(false); // the rows were read fine
    expect(snap.rows).toEqual(real.rows);
  });

  it("queues nothing for a view-only tracker (M11)", async () => {
    const b = await seeded();
    const service = await excelService(b, "read-only");
    const outcome = await service.write({
      type: "insertRow",
      fields: { company: "Acme", title: "Engineer" },
    });
    expect(outcome.status).toBe("failed");
    expect(must("error" in outcome ? outcome.error : undefined).code).toBe(
      "ReadOnly",
    );
  });

  it("a load reads the file, never the stored copy (PRD §5, M9)", async () => {
    const b = await seeded();
    const service = await excelService(b);
    await service.load();
    // An external change lands in the file between the two loads.
    await b.insertRow({ company: "Umbrella", title: "Analyst" });
    const snap = await service.load({ maxAgeMs: 30_000 });
    expect(snap.rows.map((r) => r.company)).toContain("Umbrella");
  });

  it("storage reports what the profile knows, and whether the file is here (PRD §6, §7.3)", async () => {
    const empty = new TrackerService({
      backends: fixedFactory(null),
      now: () => 0,
    });
    expect(await empty.storage()).toBeNull();
    await chromeStores().config.write(CONFIG);
    const here = new TrackerService({
      backends: fixedFactory(null),
      now: () => 0,
    });
    expect(await here.storage()).toEqual({
      type: "excel-file",
      name: "Job tracker.xlsx",
      hasFile: true,
    });
    const away = new TrackerService({
      backends: { ...fixedFactory(null), hasFile: async () => false },
      now: () => 0,
    });
    expect(await away.storage()).toEqual({
      type: "excel-file",
      name: "Job tracker.xlsx",
      hasFile: false,
    });
  });
});
