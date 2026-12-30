import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import { fixedFactory } from "@@/test/helpers/fixed-factory";
import { must } from "@@/test/helpers/must";
import { seeded } from "@@/test/helpers/tracker-service";
import { PublishedCopy } from "./published-copy";
import { EndedNames } from "./queue/ended-names";
import { WriteQueue } from "./queue/queue";
import { chromeStores } from "./stores";
import type { BackendHandle } from "./types";

const offline = new TrackerError("Offline", "No connection.");

async function setup() {
  const backend = await seeded();
  const handle: BackendHandle = {
    backend,
    kind: "google-sheets",
    config: { type: "google-sheets", id: "m1" },
    source: { name: "Mem", id: "m1" },
  };
  const queue = new WriteQueue({ now: () => 1000 });
  const copy = new PublishedCopy({
    deps: { backends: fixedFactory(handle), now: () => 1000 },
    stores: chromeStores(),
    queue,
    ended: new EndedNames(),
    access: async () => "edit",
    fail: async () => undefined,
  });
  return { backend, handle, queue, copy };
}

const insert = {
  type: "insertRow",
  fields: { company: "Acme", title: "Engineer" },
} as const;

describe("PublishedCopy", () => {
  beforeEach(() => fakeBrowser.reset());

  it("shows the shut copy until a load is tried", async () => {
    const t = await setup();
    await t.queue.push(insert);
    await t.copy.shut(t.handle, { code: "FileProblem", message: "x" }, []);
    expect(await t.copy.shutWith()).toMatchObject({
      error: { code: "FileProblem" },
    });
    vi.spyOn(t.backend, "load").mockRejectedValue(offline);
    await t.copy.load(t.handle);
    // What is wrong now is not known to be the storage being shut: the next caller reads.
    expect(await t.copy.shutWith()).toBeNull();
  });

  it("keeps an entry just written among the pending ones when the reload fails", async () => {
    const t = await setup();
    const entry = await t.queue.push(insert);
    await t.queue.remove(entry.id);
    vi.spyOn(t.backend, "load").mockRejectedValue(offline);
    const snap = await t.copy.load(t.handle, [entry]);
    expect(must(snap.pending)).toMatchObject([{ id: entry.id, written: true }]);
  });
});
