import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  onSnapshot,
  readSnapshot,
  shownDetails,
  writeSnapshot,
  type TrackerSnapshot,
} from "./snapshot";

const snap = (n: number): TrackerSnapshot => ({
  backend: "google-sheets",
  source: { name: "Mem", id: "m" },
  schema: null,
  rows: [],
  unknownLabels: [],
  loadedAt: n,
  stale: false,
  pendingWrites: 0,
  readOnly: false,
});

describe("snapshot store", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("reads null before anything is stored, then what was written under sh:snapshot", async () => {
    expect(await readSnapshot()).toBeNull();
    await writeSnapshot(snap(1));
    expect(await readSnapshot()).toEqual(snap(1));
    expect(
      (await fakeBrowser.storage.local.get("sh:snapshot"))["sh:snapshot"],
    ).toEqual(snap(1));
  });

  it("onSnapshot is called with each new snapshot until unsubscribed", async () => {
    const cb = vi.fn();
    const off = onSnapshot(cb);
    await writeSnapshot(snap(1));
    await fakeBrowser.storage.local.set({ "sh:queue": [] });
    off();
    await writeSnapshot(snap(2));
    expect(cb.mock.calls).toEqual([[snap(1)]]);
  });

  it("a snapshot without a rows array reads as null", async () => {
    await fakeBrowser.storage.local.set({ "sh:snapshot": { loadedAt: 1 } });
    expect(await readSnapshot()).toBeNull();
    await fakeBrowser.storage.local.set({
      "sh:snapshot": { rows: "nope" },
    });
    expect(await readSnapshot()).toBeNull();
    await fakeBrowser.storage.local.set({ "sh:snapshot": "text" });
    expect(await readSnapshot()).toBeNull();
  });
});

describe("shownDetails", () => {
  const email = { name: "Email", value: "a@example.com" };
  it("is undefined while the details were never read", () => {
    expect(shownDetails(null)).toBeUndefined();
    expect(shownDetails({})).toBeUndefined();
  });
  it("shows the predefined names when the sheet has no such tab, an empty list for a header alone", () => {
    expect(shownDetails({ details: null })?.map((d) => d.name)).toEqual([
      "Full name",
      "Email",
      "Phone",
      "LinkedIn",
      "GitHub",
      "Website",
    ]);
    expect(shownDetails({ details: [] })).toEqual([]);
  });
  it("applies the waiting changes in order", () => {
    expect(
      shownDetails({
        details: [email],
        pendingDetails: [
          { id: "1", op: { type: "addDetail", name: "City", value: "Oslo" } },
          {
            id: "2",
            op: { type: "renameDetail", name: "City", to: "Town", value: "" },
            written: true,
          },
        ],
      }),
    ).toEqual([email, { name: "Town", value: "Oslo" }]);
  });
});
