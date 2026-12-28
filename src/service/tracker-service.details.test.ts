import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";
import { TrackerError } from "@/errors";
import {
  PREDEFINED_DETAILS,
  type DetailChange,
  type RemovedDetail,
} from "@/tracker/details";
import { must } from "@@/test/helpers/must";

const predefined = PREDEFINED_DETAILS.map((name) => ({ name, value: "" }));

describe("TrackerService: My details (my-details HLD §4, §5)", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("a load publishes the details in the stored snapshot, as plain JSON", async () => {
    const svc = serviceFor(await seeded());
    const snap = await svc.load();
    expect(snap.details).toEqual(predefined);
    expect((await stored())?.details).toEqual(predefined);
    expect(JSON.parse(JSON.stringify(snap))).toEqual(snap);
  });

  it("a change is written and the reloaded snapshot shows it", async () => {
    const backend = await seeded();
    const svc = serviceFor(backend);
    await svc.load();
    const out = await svc.write({
      type: "changeDetail",
      change: { kind: "value", name: "Phone", value: "+48 555 010 199" },
    });
    expect(out).toEqual({ status: "done", result: null });
    expect((await stored())?.details).toContainEqual({
      name: "Phone",
      value: "+48 555 010 199",
    });
    expect((await stored())?.pendingWrites).toBe(0);
  });

  it("a removal answers with the removed row, which a restore puts back", async () => {
    const svc = serviceFor(await seeded());
    await svc.load();
    const out = await svc.write({
      type: "changeDetail",
      change: { kind: "remove", name: "Email" },
    });
    expect(out).toEqual({
      status: "done",
      result: { row: 2, cells: ["Email", ""] },
    });
    expect((await stored())?.details?.map((d) => d.name)).not.toContain(
      "Email",
    );
    await svc.write({
      type: "changeDetail",
      change: { kind: "restore", row: 2, cells: ["Email", ""] },
    });
    expect((await stored())?.details).toEqual(predefined);
  });

  it("a change of a detail that is gone fails with the reason, and the snapshot shows the current list", async () => {
    const backend = await seeded();
    const svc = serviceFor(backend);
    await svc.load();
    // The sheet changes behind the extension's back.
    await backend.changeDetail({ kind: "remove", name: "GitHub" });
    const out = await svc.write({
      type: "changeDetail",
      change: { kind: "value", name: "GitHub", value: "g" },
    });
    expect(out).toEqual({
      status: "failed",
      error: {
        code: "RowNotFound",
        message: "“GitHub” is no longer in your sheet.",
      },
    });
    expect((await stored())?.details?.map((d) => d.name)).toEqual(
      PREDEFINED_DETAILS.filter((n) => n !== "GitHub"),
    );
  });

  it("a write that cannot reach the tracker is queued, not lost", async () => {
    const backend = await seeded();
    const svc = serviceFor(backend);
    await svc.load();
    backend.failNext("Offline");
    const out = await svc.write({
      type: "changeDetail",
      change: { kind: "add", name: "Portfolio", value: "p" },
    });
    expect(out).toMatchObject({ status: "queued", error: { code: "Offline" } });
    await svc.retry();
    expect((await stored())?.details).toContainEqual({
      name: "Portfolio",
      value: "p",
    });
  });

  it("after a lapsed sign-in the last good copy keeps its details", async () => {
    const backend = await seeded();
    const svc = serviceFor(backend);
    await svc.write({
      type: "changeDetail",
      change: { kind: "value", name: "LinkedIn", value: "https://l.example/a" },
    });
    backend.load = () => Promise.reject(new TrackerError("AuthExpired"));
    const snap = await svc.load();
    expect(snap.error?.code).toBe("AuthExpired");
    expect(snap.stale).toBe(true);
    expect(snap.details).toContainEqual({
      name: "LinkedIn",
      value: "https://l.example/a",
    });
  });

  it("a written change shows in the kept copy when the read after it fails, and stays until a read succeeds", async () => {
    const backend = await seeded();
    const svc = serviceFor(backend);
    await svc.load();
    const load = backend.load.bind(backend);
    backend.load = () => Promise.reject(new TrackerError("Offline"));
    const change = (c: DetailChange) =>
      svc.write({ type: "changeDetail", change: c });
    expect(
      await change({ kind: "value", name: "Phone", value: "NEW" }),
    ).toEqual({ status: "done", result: null });
    const first = must(await stored());
    expect(first).toMatchObject({
      stale: true,
      error: { code: "Offline" },
      pendingWrites: 0,
    });
    expect(first.details).toContainEqual({ name: "Phone", value: "NEW" });
    // Another failed read keeps what was written.
    expect((await svc.load()).details).toEqual(first.details);
    // Every kind of change, one after another, each on the copy the last one left.
    await change({ kind: "add", name: "Portfolio", value: "p" });
    await change({ kind: "rename", name: "LinkedIn", to: "Li" });
    const out = await change({ kind: "remove", name: "Email" });
    const removed = (out as { result: RemovedDetail }).result;
    expect((await stored())?.details?.map((d) => d.name)).not.toContain(
      "Email",
    );
    await change({ kind: "restore", ...removed });
    const kept = must(await stored()).details;
    expect(kept?.map((d) => d.name)).toEqual([
      ...PREDEFINED_DETAILS.map((n) => (n === "LinkedIn" ? "Li" : n)),
      "Portfolio",
    ]);
    // The copy agrees with the sheet once it can be read again.
    backend.load = load;
    const fresh = await svc.load();
    expect(fresh.stale).toBe(false);
    expect(fresh.details).toEqual(kept);
  });

  it("a queued change that is refused when the queue drains is recorded for Settings to report", async () => {
    const backend = await seeded();
    const svc = serviceFor(backend);
    await svc.load();
    backend.failNext("Offline");
    const out = await svc.write({
      type: "changeDetail",
      change: { kind: "value", name: "GitHub", value: "g" },
    });
    expect(out.status).toBe("queued");
    // The detail goes from the sheet while the change waits.
    await backend.changeDetail({ kind: "remove", name: "GitHub" });
    await svc.retry();
    const snap = must(await stored());
    expect(snap.pendingWrites).toBe(0);
    expect(snap.failed).toEqual([
      {
        id: (out as { id: string }).id,
        type: "changeDetail",
        key: "GitHub",
        company: "",
        error: {
          code: "RowNotFound",
          message: "“GitHub” is no longer in your sheet.",
        },
        at: 1000,
      },
    ]);
    await svc.ackFailed({ ids: snap.failed?.map((f) => f.id) ?? [] });
    expect((await stored())?.failed).toEqual([]);
  });
});
