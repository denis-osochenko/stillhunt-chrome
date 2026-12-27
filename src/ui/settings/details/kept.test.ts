// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { keptList } from "./kept";

function setup(stored: string | null | undefined = undefined) {
  const listeners = new Set<(s: TrackerSnapshot) => void>();
  const services = fakeServices({
    snapshots: {
      read: async () =>
        stored === undefined
          ? null
          : {
              ...settingsSnap(),
              source: stored === null ? null : { name: "T", id: stored },
            },
      subscribe: (cb: (s: TrackerSnapshot) => void) => {
        listeners.add(cb);
        return () => listeners.delete(cb);
      },
    },
  } as never);
  const push = (id: string | undefined) => {
    const s = settingsSnap();
    for (const cb of [...listeners])
      cb({ ...s, source: id === undefined ? null : { name: "T", id } });
  };
  return { services, push, listeners };
}

describe("keptList", () => {
  it("gives the same list while the page shows the board, and another one per tracker", () => {
    const { services, push, listeners } = setup();
    const first = keptList(services, "a");
    first.show(() => true);
    expect(listeners.size).toBe(0);
    first.hide();
    push("a");
    expect(keptList(services, "a")).toBe(first);
    const second = keptList(services, "b");
    expect(second).not.toBe(first);
    expect(listeners.size).toBe(0);
  });

  it("starts anew after a disconnect, also with the same tracker: its Undo has nothing to refer to", () => {
    const { services, push } = setup();
    const first = keptList(services, "a");
    first.show(() => true);
    first.hide();
    push(undefined);
    expect(keptList(services, "a")).not.toBe(first);
  });

  it("starts anew when the disconnect was stored just before the section went", async () => {
    const { services } = setup(null);
    const first = keptList(services, "a");
    first.show(() => true);
    first.hide();
    await new Promise((r) => setTimeout(r));
    expect(keptList(services, "a")).not.toBe(first);
  });

  it("is not ended by a read that arrives when the section is back", async () => {
    const { services } = setup(null);
    const first = keptList(services, "a");
    first.show(() => true);
    first.hide();
    first.show(() => true);
    await new Promise((r) => setTimeout(r));
    expect(keptList(services, "a")).toBe(first);
  });

  it("starts anew when the section went because of the disconnect", () => {
    const { services } = setup();
    const first = keptList(services, "a");
    first.show(() => false);
    first.hide();
    expect(keptList(services, "a")).not.toBe(first);
  });
});
