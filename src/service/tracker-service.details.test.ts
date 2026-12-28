import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import type { MemoryBackend } from "@/backends/memory";
import type { WriteOp } from "@/backends/types";
import type { DetailChange } from "@/tracker/details";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { must } from "@@/test/helpers/must";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";
import { writeBackendConfig } from "./backend-config";
import { TrackerService } from "./tracker-service";

const op = (change: DetailChange): WriteOp => ({
  type: "changeDetail",
  change,
});
const setValue = (name: string, text: string): WriteOp =>
  op({ kind: "set", name, field: "value", text });
const snap = async () => must(await stored());
const value = async (name: string) =>
  (await snap()).details?.find((d) => d.name === name)?.value;
const failed = async () =>
  (await fakeBrowser.storage.local.get("sh:failed"))["sh:failed"];

/** A tracker whose details the service has read once. */
async function start() {
  const b = await seeded();
  const svc = serviceFor(b);
  await svc.load();
  return { b, svc };
}
/** The next detail change cannot reach Google. */
const offlineOnce = (b: MemoryBackend) =>
  vi
    .spyOn(b, "changeDetail")
    .mockRejectedValueOnce(new TrackerError("Offline", "No connection."));

describe("My details in the service", () => {
  beforeEach(() => fakeBrowser.reset());

  it("a load publishes the details, and writes nothing to a tracker without the tab", async () => {
    const { b } = await start();
    expect((await snap()).details).toHaveLength(6);
    expect((await snap()).pendingDetails).toEqual([]);
    expect(b.doc.tables.details).toBeUndefined();
  });

  it("the written list is published before the reload", async () => {
    const { b, svc } = await start();
    let before: string | undefined;
    const load = b.load.bind(b);
    vi.spyOn(b, "load").mockImplementationOnce(async () => {
      before = await value("GitHub");
      expect((await snap()).pendingDetails).toEqual([]);
      return load();
    });
    const out = await svc.write(setValue("GitHub", "gh"));
    expect(out).toMatchObject({ status: "done", result: {} });
    expect(before).toBe("gh");
    expect(await value("GitHub")).toBe("gh");
    // It leaves no `written` mark: that is for the board's rows.
    expect((await snap()).pending).toEqual([]);
  });

  it("a failed reload keeps the new list", async () => {
    const { b, svc } = await start();
    vi.spyOn(b, "load").mockRejectedValueOnce(new TrackerError("Offline"));
    await svc.write(setValue("GitHub", "gh"));
    expect(await snap()).toMatchObject({
      stale: true,
      error: { code: "Offline" },
    });
    expect(await value("GitHub")).toBe("gh");
  });

  it("done carries what was removed, for Undo", async () => {
    const { svc } = await start();
    await svc.write(setValue("GitHub", "gh"));
    const out = await svc.write(op({ kind: "remove", name: "GitHub" }));
    expect(out).toMatchObject({
      status: "done",
      result: { removed: { name: "GitHub", value: "gh", after: "LinkedIn" } },
    });
  });

  it("a queued change waits in pendingDetails, and is written on retry in order", async () => {
    const { b, svc } = await start();
    offlineOnce(b);
    const out = await svc.write(setValue("GitHub", "one"));
    expect(out).toMatchObject({ status: "queued", error: { code: "Offline" } });
    expect(await snap()).toMatchObject({
      pendingDetails: [
        { kind: "set", name: "GitHub", field: "value", text: "one" },
      ],
      pendingWrites: 1,
      waitingWrites: 1,
    });
    expect(await value("GitHub")).toBe("");
    offlineOnce(b);
    await svc.write(
      op({ kind: "set", name: "GitHub", field: "name", text: "GitLab" }),
    );
    expect((await snap()).pendingDetails).toHaveLength(2);
    await svc.retry();
    expect((await snap()).pendingDetails).toEqual([]);
    expect(await value("GitLab")).toBe("one");
  });

  it("a cancelled change is gone from pendingDetails and is never written", async () => {
    const { b, svc } = await start();
    offlineOnce(b);
    const out = await svc.write(setValue("GitHub", "gh"));
    if (out.status !== "queued") throw new Error("expected queued");
    expect(await svc.cancelPending({ id: out.id })).toBe("cancelled");
    expect((await snap()).pendingDetails).toEqual([]);
    await svc.retry();
    expect(b.doc.tables.details).toBeUndefined();
  });

  it.each([
    [setValue("Gone", "x"), "RowNotFound"],
    [op({ kind: "add", name: "email", value: "" }), "Duplicate"],
  ])("a refusal is answered and stores no failure %#", async (write, code) => {
    const { b, svc } = await start();
    expect(await svc.write(write)).toMatchObject({
      status: "failed",
      error: { code },
    });
    expect(b.doc.tables.details).toBeUndefined();
    expect((await snap()).failed).toEqual([]);
    expect((await snap()).pendingDetails).toEqual([]);
  });

  it("a failure nobody waits for is recorded by name, without the value", async () => {
    const { b, svc } = await start();
    offlineOnce(b);
    await svc.write(op({ kind: "add", name: "Blog", value: "private-value" }));
    // Another device adds the same name meanwhile.
    b.doc.tables.details = [
      ["Name", "Value"],
      ["blog", "theirs"],
    ];
    await svc.retry();
    expect((await snap()).failed).toMatchObject([
      {
        type: "detail",
        key: "blog",
        company: "Blog",
        error: { code: "Duplicate" },
      },
    ]);
    expect(JSON.stringify(await failed())).not.toContain("private-value");
    expect((await snap()).details).toEqual([{ name: "blog", value: "theirs" }]);
  });

  it("Forbidden turns the tracker read-only; after that nothing is queued", async () => {
    const b = await seeded();
    const config = { type: "google-sheets", id: "m1" } as const;
    await writeBackendConfig(config);
    const svc = new TrackerService({
      backends: fixedFactory(
        {
          backend: b,
          kind: "google-sheets",
          config,
          source: { name: "Mem", id: "m1" },
        },
        { canEdit: false },
      ),
      now: () => 1000,
    });
    await svc.load();
    const spy = vi
      .spyOn(b, "changeDetail")
      .mockRejectedValue(new TrackerError("Forbidden", "no"));
    for (let i = 0; i < 2; i++)
      expect(await svc.write(setValue("GitHub", "gh"))).toMatchObject({
        status: "failed",
        error: { code: "ReadOnly" },
      });
    expect((await snap()).readOnly).toBe(true);
    expect(spy).toHaveBeenCalledOnce();
    expect((await snap()).pendingWrites).toBe(0);
  });

  it("another tracker's list is not kept when its own load fails", async () => {
    const { b, svc } = await start();
    await svc.write(setValue("GitHub", "gh"));
    vi.spyOn(b, "load").mockRejectedValue(new TrackerError("Offline"));
    const other = new TrackerService({
      backends: fixedFactory({
        backend: b,
        kind: "google-sheets",
        config: { type: "google-sheets", id: "m2" },
        source: { name: "Other", id: "m2" },
      }),
      now: () => 2000,
    });
    await other.load();
    expect(await snap()).not.toHaveProperty("details");
  });
});
