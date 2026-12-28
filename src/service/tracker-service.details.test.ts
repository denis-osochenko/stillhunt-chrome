import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { must } from "@@/test/helpers/must";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";
import type { MemoryBackend } from "@/backends/memory";
import { parseDetails, SEED_DETAIL_NAMES } from "@/tracker/details";
import { writeAccess } from "./access";
import { WriteQueue } from "./queue";
import type { TrackerSnapshot } from "./contract/snapshot";
import { TrackerService } from "./tracker-service";
import type { BackendHandle } from "./types";

const setPhone = {
  type: "changeDetails",
  change: { kind: "setValue", name: "Phone", value: "+48 555 010 199" },
} as const;

const snapshot = async (): Promise<TrackerSnapshot> => must(await stored());
const phone = (s: TrackerSnapshot): string | undefined =>
  s.details?.find((d) => d.name === "Phone")?.value;
const queued = () => new WriteQueue({ now: () => 1 }).length();

const handleFor = (backend: MemoryBackend, id: string): BackendHandle => ({
  backend,
  kind: "google-sheets",
  config: { type: "google-sheets", id },
  source: { name: "Mem", id },
});

describe("TrackerService details (my-details HLD §7)", () => {
  beforeEach(() => fakeBrowser.reset());

  it("puts details in the stored snapshot after a load", async () => {
    const b = await seeded();
    await b.changeDetails(setPhone.change);
    const snap = await serviceFor(b).load();
    expect(phone(snap)).toBe("+48 555 010 199");
    expect((await snapshot()).details).toEqual(snap.details);
  });

  it("uses the predefined names when the backend returns no details", async () => {
    const b = await seeded();
    const load = b.load.bind(b);
    b.load = async () => {
      const result = await load();
      delete result.details;
      return result;
    };
    const snap = await serviceFor(b).load();
    expect(snap.details).toEqual(parseDetails(undefined));
    expect(snap.details?.map((d) => d.name)).toEqual([...SEED_DETAIL_NAMES]);
  });

  it("keeps details through a failed load of the same tracker, and drops them on switch and disconnect", async () => {
    const b = await seeded();
    await b.changeDetails(setPhone.change);
    let handle: BackendHandle | null = handleFor(b, "m1");
    const service = new TrackerService({
      backends: { ...fixedFactory(null), current: async () => handle },
      now: () => 1000,
    });
    await service.load();

    b.failNext("Offline");
    const same = await service.load();
    expect(same.stale).toBe(true);
    expect(phone(same)).toBe("+48 555 010 199");

    handle = handleFor(b, "m2");
    b.failNext("Offline");
    const other = await service.load();
    expect(other).not.toHaveProperty("details");
    expect(await snapshot()).not.toHaveProperty("details");

    await service.load();
    expect((await snapshot()).details).toBeDefined();
    handle = null;
    expect(await service.disconnect()).not.toHaveProperty("details");
    expect(await snapshot()).not.toHaveProperty("details");
  });

  it("changeDetails answers done with the backend's result, and the reloaded snapshot shows the change", async () => {
    const service = serviceFor(await seeded());
    await service.load();
    expect(await service.write(setPhone)).toEqual({
      status: "done",
      result: {},
    });
    expect(phone(await snapshot())).toBe("+48 555 010 199");

    const out = await service.write({
      type: "changeDetails",
      change: { kind: "remove", name: "Phone" },
    });
    expect(out).toMatchObject({
      status: "done",
      result: { removed: { name: "Phone", value: "+48 555 010 199" } },
    });
    expect(phone(await snapshot())).toBeUndefined();
  });

  it("answers queued on Offline, and the next retry applies the change", async () => {
    const b = await seeded();
    const service = serviceFor(b);
    await service.load();
    b.failNext("Offline");
    expect(await service.write(setPhone)).toMatchObject({ status: "queued" });
    expect(phone(await snapshot())).toBe("");
    await service.retry();
    expect(phone(await snapshot())).toBe("+48 555 010 199");
    expect(await queued()).toBe(0);
  });

  it("answers failed with DetailNotFound and its message, then reloads", async () => {
    const b = await seeded();
    const service = serviceFor(b);
    await service.load();
    await b.changeDetails(setPhone.change); // changed elsewhere: only a reload shows it
    const out = await service.write({
      type: "changeDetails",
      change: { kind: "remove", name: "Fax" },
    });
    expect(out).toEqual({
      status: "failed",
      error: {
        code: "DetailNotFound",
        message: "“Fax” is no longer in your sheet.",
      },
    });
    expect(phone(await snapshot())).toBe("+48 555 010 199");
    expect(await queued()).toBe(0);
  });

  it("refuses with ReadOnly on a view-only tracker and queues nothing", async () => {
    await fakeBrowser.storage.sync.set({
      "sh:backend": { type: "google-sheets", sheetId: "m1", sheetName: "Mem" },
    });
    await writeAccess("google-sheets:m1", "read-only", 1);
    const b = await seeded();
    const out = await serviceFor(b).write(setPhone);
    expect(out).toMatchObject({
      status: "failed",
      error: { code: "ReadOnly" },
    });
    expect(await queued()).toBe(0);
    expect(b.doc.details).toBeUndefined();
  });

  it("counts a waiting details change in pendingWrites and lists it in neither pending nor failed", async () => {
    const b = await seeded();
    const service = serviceFor(b);
    await service.load();
    b.failNext("Offline");
    await service.write({
      type: "changeDetails",
      change: { kind: "remove", name: "Fax" },
    });
    const waiting = await snapshot();
    expect(waiting.pendingWrites).toBe(1);
    expect(waiting.pending).toEqual([]);
    expect(waiting.failed).toEqual([]);

    await service.retry(); // refused now, with nobody waiting for it
    const after = await snapshot();
    expect(after.pendingWrites).toBe(0);
    expect(after.pending).toEqual([]);
    expect(after.failed).toEqual([]);
  });

  it("the snapshot with details survives a JSON round trip", async () => {
    const snap = await serviceFor(await seeded()).load();
    expect(snap.details).toHaveLength(SEED_DETAIL_NAMES.length);
    expect(JSON.parse(JSON.stringify(snap))).toStrictEqual(snap);
  });
});
