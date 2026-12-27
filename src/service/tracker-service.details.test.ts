/** My details through the service: waiting and failed changes in the snapshot (my-details HLD §4.8, §5). */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import type { WriteOp } from "@/backends/types";
import type { DetailChange } from "@/tracker/details";
import { restoreOf } from "@@/test/helpers/details";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";
import { detailNotes } from "./detail-changes";

const op = (change: DetailChange): WriteOp => ({
  type: "changeDetails",
  change,
});
const setValue = (name: string, value: string) =>
  op({ kind: "setValue", name, value });
const valueOf = async (name: string) =>
  (await stored())?.details?.find((d) => d.name === name)?.value;

const notes = () => detailNotes.all();
const PHONE = { name: "Phone", value: "", after: "Email" };

beforeEach(() => fakeBrowser.reset());

describe("changeDetails", () => {
  it("the snapshot carries the details and a change's result", async () => {
    const svc = serviceFor(await seeded());
    const first = await svc.load();
    expect(first.details?.map((d) => d.name)).toEqual([
      "Full name",
      "Email",
      "Phone",
      "LinkedIn",
      "GitHub",
      "Website",
    ]);
    expect(first.pendingDetails).toEqual([]);
    expect(await svc.write(setValue("Phone", "+48"))).toEqual({
      status: "done",
      result: null,
    });
    expect(await valueOf("Phone")).toBe("+48");

    const id = "removal";
    await svc.write(op({ kind: "remove", name: "Phone", id }));
    expect((await notes())[0]).toMatchObject({
      id,
      removed: { name: "Phone", value: "+48", after: "Email" },
    });
    expect(
      await svc.write(op({ ...restoreOf(PHONE), value: "+48", follows: id })),
    ).toEqual({ status: "done", result: null });
    expect(await notes()).toEqual([]);
    expect((await stored())?.details?.[2]).toEqual({
      name: "Phone",
      value: "+48",
    });
  });

  it("a change that cannot reach Google waits in pendingDetails and runs later, in order", async () => {
    const b = await seeded();
    const svc = serviceFor(b);
    await svc.load();
    const call = vi
      .spyOn(b, "changeDetails")
      .mockRejectedValueOnce(new TrackerError("Offline"));
    const rename = { kind: "rename", name: "GitHub", to: "Git" } as const;
    const set = { kind: "setValue", name: "Git", value: "x" } as const;
    expect((await svc.write(op(rename))).status).toBe("queued");
    call.mockRejectedValueOnce(new TrackerError("Offline"));
    expect((await svc.write(op(set))).status).toBe("queued");
    expect((await stored())?.pendingDetails).toEqual([rename, set]);
    expect((await stored())?.details?.[4]?.name).toBe("GitHub");

    await svc.retry();
    expect((await stored())?.pendingDetails).toEqual([]);
    expect((await stored())?.details?.[4]).toEqual({ name: "Git", value: "x" });
  });

  it("a saved change shows even when the reload after it fails", async () => {
    const b = await seeded();
    const svc = serviceFor(b);
    await svc.load();
    vi.spyOn(b, "load").mockRejectedValueOnce(new TrackerError("Offline"));
    expect((await svc.write(setValue("Phone", "+48"))).status).toBe("done");
    expect(await stored()).toMatchObject({ stale: true, pendingDetails: [] });
    expect(await valueOf("Phone")).toBe("+48");
  });

  it("a waiting change that is refused later is recorded under the detail's name", async () => {
    const b = await seeded();
    const svc = serviceFor(b);
    await svc.load();
    const call = vi
      .spyOn(b, "changeDetails")
      .mockRejectedValueOnce(new TrackerError("Offline"));
    await svc.write(setValue("Phone", "+48"));
    call.mockRejectedValueOnce(new TrackerError("RowNotFound", "gone"));
    await svc.retry();
    expect((await stored())?.failed).toMatchObject([
      {
        type: "detail",
        company: "Phone",
        key: "",
        error: { code: "RowNotFound", message: "gone" },
      },
    ]);
    expect(await valueOf("Phone")).toBe("");
  });

  it("a waiting removal that finds no row ends quietly", async () => {
    const b = await seeded();
    const svc = serviceFor(b);
    await svc.load();
    const call = vi
      .spyOn(b, "changeDetails")
      .mockRejectedValueOnce(new TrackerError("Offline"));
    await svc.write(op({ kind: "remove", name: "Phone" }));
    call.mockRejectedValueOnce(new TrackerError("RowNotFound", "gone"));
    await svc.retry();
    expect((await stored())?.failed).toEqual([]);
    expect((await stored())?.pendingWrites).toBe(0);
  });

  it("the content script's copy has none of it", async () => {
    const svc = serviceFor(await seeded());
    await svc.load();
    await svc.write(setValue("Phone", "+48 555 010"));
    const page = (await fakeBrowser.storage.session.get("sh:page"))["sh:page"];
    expect(page).toBeDefined();
    expect(JSON.stringify(page)).not.toMatch(/555|Phone/);
  });
});
