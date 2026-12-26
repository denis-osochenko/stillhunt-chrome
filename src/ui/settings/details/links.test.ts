// The Settings controller over the real service and memory backend: what follows a refused name.
import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import type { TrackerBackend } from "@/backends/types";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { DetailChange } from "@/tracker/details";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";
import { must } from "@@/test/helpers/must";
import { until } from "@@/test/helpers/until";
import { createDetails } from "./controller.svelte";
import type { Field } from "./controller.svelte";

const HEAD = ["Name", "Value"];
const TAKEN = "“Blog” is already in the list.";

/** A Settings section wired as the app wires it, over a tab that others may edit. */
async function page() {
  const inner = await seeded();
  inner.doc = {
    ...inner.doc,
    tables: { ...inner.doc.tables, details: [HEAD, ["Website", "w"]] },
  };
  const net = { off: false };
  const backend = new Proxy(inner, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (typeof v !== "function") return v;
      return async (...args: unknown[]) => {
        if (net.off) throw new TrackerError("Offline");
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  }) as TrackerBackend;
  const service = serviceFor(backend);
  await service.load();
  let snapshot = must(await stored());
  const calls: Promise<unknown>[] = [];
  const rpc = (method: string, params: unknown) => {
    const p = params as {
      change: DetailChange;
      tracker?: string;
      id: string;
    };
    const call =
      method === "tracker.cancelPending"
        ? service.cancelPending({ id: p.id })
        : service.write({ type: "detail", change: p.change }, p.tracker);
    calls.push(call);
    return call as Promise<WriteOutcome>;
  };
  const ctl = createDetails(rpc as never, () => snapshot);
  fakeBrowser.storage.onChanged.addListener((changes) => {
    const next = changes["sh:snapshot"]?.newValue;
    if (!next) return;
    snapshot = next as TrackerSnapshot;
    ctl.snapshotChanged();
  });
  const row = (name: string | null) =>
    must(ctl.rows.find((r) => r.saved === name));
  return {
    ctl,
    net,
    row,
    /** Someone else gives a row of their own this name. */
    theirs(name: string) {
      const details = [...must(inner.doc.tables.details), [name, "THEIRS"]];
      inner.doc = { ...inner.doc, tables: { ...inner.doc.tables, details } };
    },
    sheet: () => inner.doc.tables.details,
    enter(id: number, field: Field, text: string) {
      ctl.type(id, field, text);
      ctl.commit(id, field);
    },
    async answered() {
      await Promise.all(calls);
      await new Promise((r) => setTimeout(r));
    },
    async back() {
      net.off = false;
      await service.retry();
    },
  };
}

describe("a refused name takes what was sent after it", () => {
  beforeEach(() => fakeBrowser.reset());

  it.each([["online"], ["offline"]])(
    "%s: a renamed row's value never reaches the row that has the name",
    async (mode) => {
      const s = await page();
      const id = s.row("Website").id;
      s.net.off = mode === "offline";
      s.theirs("Blog");
      s.enter(id, "name", "Blog");
      s.enter(id, "value", "mine");
      await s.answered();
      if (mode === "offline") await s.back();
      expect(s.sheet()).toEqual([HEAD, ["Website", "w"], ["Blog", "THEIRS"]]);
      await until(() => expect(s.row("Website").error).toBe(TAKEN));
      expect(s.ctl.message).not.toContain("saved");
      expect(s.row("Website")).toMatchObject({
        id,
        nameDraft: "Blog",
        valueDraft: "mine",
      });
      expect(s.row("Blog")).toMatchObject({
        savedValue: "THEIRS",
        valueDraft: null,
      });
    },
  );

  it.each([["online"], ["offline"]])(
    "%s: removing a renamed row does not remove the row that has the name",
    async (mode) => {
      const s = await page();
      s.net.off = mode === "offline";
      s.theirs("Blog");
      const id = s.row("Website").id;
      s.enter(id, "name", "Blog");
      s.ctl.remove(id);
      await s.answered();
      if (mode === "offline") await s.back();
      expect(s.sheet()).toEqual([HEAD, ["Website", "w"], ["Blog", "THEIRS"]]);
      await until(() => expect(s.ctl.message).toBe(TAKEN));
      expect(s.ctl.canUndo).toBe(false);
      expect(s.row("Website")).toBeDefined();
    },
  );

  it.each([["online"], ["offline"]])(
    "%s: an added row's value never reaches the row that has the name",
    async (mode) => {
      const s = await page();
      s.net.off = mode === "offline";
      s.theirs("Portfolio");
      const id = s.ctl.add();
      s.enter(id, "name", "Portfolio");
      s.enter(id, "value", "mine");
      await s.answered();
      if (mode === "offline") await s.back();
      expect(s.sheet()?.at(-1)).toEqual(["Portfolio", "THEIRS"]);
      await until(() =>
        expect(s.row(null)).toMatchObject({
          nameDraft: "Portfolio",
          valueDraft: "mine",
        }),
      );
      expect(s.ctl.message).not.toContain("saved");
    },
  );

  it("follows a chain of renames", async () => {
    const s = await page();
    s.net.off = true;
    s.theirs("Blog");
    const id = s.row("Website").id;
    s.enter(id, "name", "Blog");
    s.enter(id, "name", "News");
    s.enter(id, "value", "mine");
    await s.answered();
    await s.back();
    expect(s.sheet()).toEqual([HEAD, ["Website", "w"], ["Blog", "THEIRS"]]);
    await until(() =>
      expect(s.row("Website")).toMatchObject({
        nameDraft: "News",
        valueDraft: "mine",
      }),
    );
  });

  it("keeps the newest of the values sent for a refused addition", async () => {
    const s = await page();
    s.net.off = true;
    s.theirs("Portfolio");
    const id = s.ctl.add();
    s.enter(id, "value", "first");
    s.enter(id, "name", "Portfolio");
    s.enter(id, "value", "newer");
    s.enter(id, "value", "newest");
    await s.answered();
    await s.back();
    await until(() =>
      expect(s.row(null)).toMatchObject({
        nameDraft: "Portfolio",
        valueDraft: "newest",
      }),
    );
    expect(s.sheet()?.at(-1)).toEqual(["Portfolio", "THEIRS"]);
  });

  it("does not bring back a refused addition that was removed", async () => {
    const s = await page();
    s.net.off = true;
    s.theirs("Portfolio");
    const id = s.ctl.add();
    s.enter(id, "name", "Portfolio");
    s.ctl.remove(id);
    await s.answered();
    await s.back();
    await until(() => expect(s.ctl.message).toContain("already in the list"));
    expect(s.ctl.rows.filter((r) => r.saved === null)).toEqual([]);
    expect(s.sheet()?.at(-1)).toEqual(["Portfolio", "THEIRS"]);
  });

  it("keeps a value being typed in its own row when the refusal arrives", async () => {
    const s = await page();
    s.net.off = true;
    s.theirs("Blog");
    const id = s.row("Website").id;
    s.enter(id, "name", "Blog");
    await s.answered();
    s.ctl.type(id, "value", "half");
    await s.back();
    await until(() =>
      expect(s.row("Website")).toMatchObject({ id, valueDraft: "half" }),
    );
    expect(s.row("Blog").valueDraft).toBeNull();
    s.ctl.flush();
    await s.answered();
    expect(s.sheet()?.[2]).toEqual(["Blog", "THEIRS"]);
  });
});
