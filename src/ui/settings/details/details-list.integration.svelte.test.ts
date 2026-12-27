// @vitest-environment happy-dom
/**
 * The section's list against the real service and the Sheets backend over the fake API,
 * with snapshots pushed through storage as the page gets them: the order of pushes and
 * answers is the worker's, not the test's.
 */
import { flushSync } from "svelte";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import { onSnapshot, type TrackerSnapshot } from "@/service/contract/snapshot";
import { SEED_DETAIL_NAMES, type DetailChange } from "@/tracker/details";
import { must } from "@@/test/helpers/must";
import { seedTables, setup } from "@@/test/helpers/sheets-backend";
import { serviceFor } from "@@/test/helpers/tracker-service";
import { until } from "@@/test/helpers/until";
import { createDetailsList } from "./details-list.svelte";

const stops: (() => void)[] = [];
beforeEach(() => fakeBrowser.reset());
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

/** A list on a tracker made before it had the tab. */
async function open() {
  const { backend } = setup(seedTables());
  const network = { offline: false };
  // Google out of reach: every backend call fails as a dropped connection does.
  const gated = new Proxy(backend, {
    get(target, prop, receiver) {
      const v = Reflect.get(target, prop, receiver) as unknown;
      if (typeof v !== "function") return v;
      return async (...args: unknown[]) => {
        if (network.offline) throw new TrackerError("Offline");
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  const svc = serviceFor(gated);
  let current = $state.raw<TrackerSnapshot>(await svc.load());
  stops.push(onSnapshot((s) => (current = s)));
  const rpc = async (method: string, params: unknown) => {
    if (method === "tracker.changeDetails") {
      const { change } = params as { change: DetailChange };
      return svc.write({ type: "changeDetails", change });
    }
    if (method === "tracker.undoDetail")
      return svc.undoDetail(params as { undoId: string });
    throw new Error(`Unexpected ${method}`);
  };
  let list!: ReturnType<typeof createDetailsList>;
  stops.push(
    $effect.root(() => {
      list = createDetailsList({
        rpc: rpc as never,
        snapshot: () => current,
      });
    }),
  );
  flushSync();
  const rows = () => must(list.rows);
  const id = (name: string) => must(rows().find((r) => r.name === name)).id;
  return {
    list,
    network,
    id,
    pairs: () => rows().map((r) => [r.name, r.value]),
    type(row: number, field: "name" | "value", text: string) {
      list.input(row, field, text);
      return list.commit(row, field);
    },
    /** What a fresh read of the sheet lists. */
    sheet: async () =>
      (await backend.load()).details?.map((d) => [d.name, d.value]),
    /** The ids on screen, to see that no row was replaced. */
    ids: () => rows().map((r) => r.id),
  };
}

/** The pushes still on their way arrive. */
const pushes = () => new Promise((r) => setTimeout(r, 10));

describe("My details list with the real service", () => {
  it("creates the tab with the first change and keeps every row in place", async () => {
    const t = await open();
    expect(t.pairs()).toEqual(SEED_DETAIL_NAMES.map((n) => [n, ""]));
    const before = t.ids();
    await t.type(t.id("GitHub"), "value", "gh/ada");
    await pushes();
    expect(t.list.message).toBe("GitHub saved.");
    expect(t.ids()).toEqual(before);
    expect(t.pairs()).toEqual(await t.sheet());
  });

  it("renames, gives the renamed row a value, and adds a row with both", async () => {
    const t = await open();
    const github = t.id("GitHub");
    const rename = t.type(github, "name", "Code");
    const value = t.type(github, "value", "gh/ada");
    const added = t.list.add();
    t.list.input(added, "value", "@ada");
    const add = t.type(added, "name", "Handle");
    const late = t.type(added, "value", "@countess");
    await Promise.all([rename, value, add, late]);
    await pushes();
    expect(t.pairs()).toEqual(await t.sheet());
    expect(t.pairs()).toContainEqual(["Code", "gh/ada"]);
    expect(t.pairs().at(-1)).toEqual(["Handle", "@countess"]);
    expect(t.ids()).toContain(github);
    expect(t.ids().at(-1)).toBe(added);
  });

  it("removes a row and puts it back where it was", async () => {
    const t = await open();
    await t.type(t.id("Email"), "value", "a@b.c");
    await pushes();
    const before = t.pairs();
    await t.list.remove(t.id("Email"));
    await pushes();
    expect(t.list.message).toBe("Email removed.");
    expect(t.pairs()).toEqual(await t.sheet());
    await t.list.undoRemove();
    await pushes();
    expect(t.list.message).toBe("Email put back.");
    expect(t.pairs()).toEqual(before);
    expect(await t.sheet()).toEqual(before);
  });

  it("shows queued changes, and Undo of a queued removal drops it", async () => {
    const t = await open();
    await t.type(t.id("Email"), "value", "a@b.c");
    await pushes();
    t.network.offline = true;
    await t.type(t.id("Phone"), "value", "+48");
    await pushes();
    expect(t.list.message).toMatch(/^Not saved yet/);
    expect(t.pairs()).toContainEqual(["Phone", "+48"]);
    await t.list.remove(t.id("Email"));
    await pushes();
    expect(t.pairs().map(([n]) => n)).not.toContain("Email");
    await t.list.undoRemove();
    await pushes();
    await until(() => expect(t.pairs()).toContainEqual(["Email", "a@b.c"]));
    expect(t.pairs()).toHaveLength(SEED_DETAIL_NAMES.length);
  });
});
