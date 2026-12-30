/** my-details HLD §15: the worker may stop after any storage write or request; the next one ends with the same sheet. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { TrackerError } from "@/errors";
import type { DetailChange } from "@/tracker/details";
import { seeded, serviceFor, stored } from "@@/test/helpers/tracker-service";

const H = ["Name", "Value", "Own"];
const BEFORE = [H, ["Phone", "1", "p"], ["Email", "e", "m"]];
/** Somebody added a Mobile while the changes waited. */
const THEIRS = [
  H,
  ["Phone", "1", "p"],
  ["Mobile", "999", "theirs"],
  ["Email", "e", "m"],
];
const rename = (text: string): DetailChange => ({
  kind: "set",
  name: "Phone",
  field: "name",
  text,
});
const value = (name: string): DetailChange => ({
  kind: "set",
  name,
  field: "value",
  text: "111",
});
const add: DetailChange = { kind: "add", name: "Mobile", value: "" };

/** Queues the changes offline, then runs them in a worker that stops after step `at` (0: never), then in a new one. */
async function run(changes: DetailChange[], sheet: string[][], at: number) {
  fakeBrowser.reset();
  const b = await seeded();
  const show = (details: string[][]) => {
    b.doc = { ...b.doc, tables: { ...b.doc.tables, details } };
  };
  show(BEFORE);
  const first = serviceFor(b);
  await first.load();
  const offline = vi
    .spyOn(b, "changeDetail")
    .mockRejectedValue(
      new TrackerError("Offline", "x", undefined, undefined, true),
    );
  for (const change of changes)
    await first.write({ type: "changeDetail", change });
  offline.mockRestore();
  show(sheet);

  let steps = 0;
  let stopped = false;
  const never = () => new Promise<never>(() => undefined);
  const step = async <T>(act: () => Promise<T>): Promise<T> => {
    if (stopped) return never();
    const v = await act();
    stopped = ++steps === at;
    return stopped ? never() : v;
  };
  const area = fakeBrowser.storage.local;
  const set = area.set.bind(area);
  const write = b.changeDetail.bind(b);
  const spies = [
    vi
      .spyOn(area, "set")
      .mockImplementation(((v: Record<string, unknown>) =>
        step(() => set(v))) as never),
    vi
      .spyOn(b, "changeDetail")
      .mockImplementation((...args) => step(() => write(...args))),
  ];
  let ended = false;
  void serviceFor(b)
    .retry()
    .then(() => (ended = true));
  await vi.waitUntil(() => ended || stopped, { interval: 1 });
  for (const s of spies) s.mockRestore();
  if (stopped) {
    const next = serviceFor(b);
    await next.retry();
    await next.load(); // as a page does when it opens
  }
  const snap = await stored();
  return {
    stopped,
    names: (snap?.endedNames ?? []).map((e) => e.error?.code ?? "written"),
    end: {
      sheet: b.doc.tables.details,
      told: (snap?.failed ?? []).map((f) => f.company),
      waiting: snap?.pendingWrites,
    },
  };
}

beforeEach(() => fakeBrowser.reset());
afterEach(() => vi.restoreAllMocks());

it.each<[string, DetailChange[], string[][], string[][], string[]]>([
  ["a refused rename", [rename("Mobile")], THEIRS, THEIRS, ["Phone"]],
  ["a refused new detail", [add], THEIRS, THEIRS, ["Mobile"]],
  [
    "a value, then a rename",
    [value("Phone"), rename("Cell")],
    BEFORE,
    [H, ["Cell", "111", "p"], ["Email", "e", "m"]],
    [],
  ],
  [
    "a removal",
    [{ kind: "remove", name: "Phone" }],
    BEFORE,
    [H, ["Email", "e", "m"]],
    [],
  ],
])("%s", async (_, changes, before, sheet, told) => {
  const end = { sheet, told, waiting: 0 };
  const whole = await run(changes, before, 0);
  expect(whole.end).toEqual(end);
  let at = 1;
  for (; at < 60; at++) {
    const r = await run(changes, before, at);
    expect(r.end, `stopped after step ${at}`).toEqual(end);
    // How a name change ended may be unknown, never wrong.
    if (r.names.length > 0) expect(r.names).toEqual(whole.names);
    if (!r.stopped) break;
  }
  expect(at).toBeGreaterThan(3);
});
