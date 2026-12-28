import { vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Detail, DetailChange, RemovedDetail } from "@/tracker/details";
import { createDetailsEditor } from "@/ui/settings/details/editor.svelte";
import { must } from "./must";

export const OFFLINE_TEXT =
  "Not saved yet (Can't reach Google right now. Check your connection and try again.). It will be saved when the tracker is reachable again.";

export const done = (removed?: RemovedDetail): WriteOutcome => ({
  status: "done",
  result: removed === undefined ? {} : { removed },
});
export const queued = (id = "q1"): WriteOutcome => ({
  status: "queued",
  id,
  error: { code: "Offline", message: "offline" },
});
export const failed = (
  code: "DetailExists" | "DetailNotFound" | "Forbidden" | "ReadOnly",
  message: string,
): WriteOutcome => ({ status: "failed", error: { code, message } });
export const exists = (name: string) =>
  failed("DetailExists", `“${name}” is already in the list.`);
export const gone = (name: string) =>
  failed("DetailNotFound", `“${name}” is no longer in your sheet.`);
export const viewOnly = () =>
  failed("ReadOnly", "This spreadsheet is view-only.");
export const VIEW_ONLY_TEXT = "Could not save: This spreadsheet is view-only.";

export const LIST: Detail[] = [
  { name: "LinkedIn", value: "in/alex", row: 5 },
  { name: "GitHub", value: "alex", row: 6 },
  { name: "Website", value: "", row: 7 },
];

export function detailsSnap(
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My tracker", id: "sheet1" },
    schema: null,
    rows: [],
    unknownLabels: [],
    readOnly: false,
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    details: LIST,
    ...over,
  };
}

export const otherTracker = () =>
  detailsSnap({
    source: { name: "Other", id: "sheet2" },
    details: [{ name: "GitHub", value: "other", row: 2 }],
  });

/** Lets everything on the editor's chain that has its answer finish. */
export const settle = () => new Promise<void>((r) => setTimeout(r));

export function deferred<T>() {
  let resolve: (v: T) => void = () => {};
  let reject: (e: unknown) => void = () => {};
  const promise = new Promise<T>((a, b) => {
    resolve = a;
    reject = b;
  });
  return { promise, resolve, reject };
}

/** An editor whose changes get the prepared answers in turn, then `done`. */
export function detailsEditor(start: TrackerSnapshot = detailsSnap()) {
  let current = start;
  const calls: DetailChange[] = [];
  const log: string[] = [];
  const answers: (WriteOutcome | Promise<WriteOutcome>)[] = [];
  const cancel = vi.fn(
    async (id: string): Promise<"cancelled" | "notFound"> => {
      log.push(`cancel ${id}`);
      return "cancelled";
    },
  );
  const ed = createDetailsEditor({
    change: async (c) => {
      // What a page can send: no reactive proxy survives the message.
      calls.push(structuredClone(c));
      log.push(c.kind);
      return answers.shift() ?? done();
    },
    cancel,
    snapshot: () => current,
  });
  const at = (name: string) =>
    must(
      ed.rows.find((r) => r.saved?.name === name),
      `the row ${name}`,
    );
  return {
    ed,
    calls,
    log,
    cancel,
    answer: (...a: (WriteOutcome | Promise<WriteOutcome>)[]) =>
      answers.push(...a),
    /** The next change stays unanswered until the test answers it. */
    wait() {
      const d = deferred<WriteOutcome>();
      answers.push(d.promise);
      return d;
    },
    reject: (e: unknown = new Error("closed")) => {
      const p = Promise.reject<WriteOutcome>(e);
      p.catch(() => {});
      answers.push(p);
    },
    push(s: TrackerSnapshot) {
      current = s;
      ed.sync();
    },
    /** The page has the snapshot; the section has not told the editor yet. */
    arrive(s: TrackerSnapshot) {
      current = s;
    },
    at,
    id: (name: string) => at(name).id,
    row: (id: number) =>
      must(
        ed.rows.find((r) => r.id === id),
        `row ${id}`,
      ),
    names: () => ed.rows.map((r) => r.saved?.name ?? null),
    async rename(name: string, to: string) {
      const { id } = at(name);
      ed.setName(id, to);
      await ed.commit(id, "name");
      return id;
    },
    async setValue(name: string, value: string) {
      const { id } = at(name);
      ed.setValue(id, value);
      await ed.commit(id, "value");
      return id;
    },
  };
}
