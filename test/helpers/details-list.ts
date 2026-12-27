/** The Settings → My details list over an rpc that the test answers. */
import { expect, vi } from "vitest";
import type { TrackerErrorCode } from "@/errors";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Detail, DetailChange } from "@/tracker/details";
import {
  createDetailsList,
  type DetailsList,
} from "@/ui/settings/details/list.svelte";
import { must } from "./must";
import { settingsSnap } from "./settings";

export const detail = (name: string, value = ""): Detail => ({ name, value });
export const START = [
  detail("Phone", "+48"),
  detail("GitHub", "gh"),
  detail("Web"),
];

export const done = (result: unknown = null): WriteOutcome => ({
  status: "done",
  result,
});
export const error = (code: TrackerErrorCode, message = "boom") => ({
  code,
  message,
});
export const failed = (
  code: TrackerErrorCode,
  message?: string,
): WriteOutcome => ({
  status: "failed",
  error: error(code, message),
});
export const queued = (id = "q1"): WriteOutcome => ({
  status: "queued",
  id,
  error: error("Offline"),
});

/** A list over an rpc whose answers the test gives, one call at a time. */
export function setup(details: Detail[] = START, current?: () => boolean) {
  const calls: {
    method: string;
    params: unknown;
    resolve: (v: unknown) => void;
    reject: (e: unknown) => void;
  }[] = [];
  const rpc = vi.fn(
    (method: string, params: unknown) =>
      new Promise((resolve, reject) => {
        calls.push({ method, params, resolve, reject });
      }),
  );
  const list = createDetailsList({
    rpc: rpc as never,
    ...(current && { current }),
  });
  const push = (d: Detail[], over: Partial<TrackerSnapshot> = {}) =>
    list.sync(settingsSnap({ details: d, ...over }));
  push(details);
  /** The change of a call, with its ids. */
  const change = (i: number) =>
    (must(calls[i]).params as { change: DetailChange }).change;
  /** Every call so far, changes without their ids. */
  const sent = () =>
    calls.map((c, i) => {
      if (c.method !== "tracker.changeDetails") return { [c.method]: c.params };
      const { id, follows, ...rest } = change(i);
      expect(id).toMatch(/^[0-9a-f-]{36}$/);
      expect(follows).not.toBe(id);
      return rest;
    });
  const answer = async (i: number, outcome: unknown = done()) => {
    must(calls[i]).resolve(outcome);
    await new Promise((r) => setTimeout(r));
  };
  return { list, push, sent, change, answer, calls };
}

export const row = (list: DetailsList, i: number) => must(list.rows[i]);
export const names = (list: DetailsList) => list.rows.map((r) => r.name);
export function type(
  list: DetailsList,
  i: number,
  field: "name" | "value",
  text: string,
) {
  const r = row(list, i);
  list.focus(r);
  list.input(r, field, text);
  return r;
}
export function edit(
  list: DetailsList,
  i: number,
  field: "name" | "value",
  text: string,
) {
  list.commit(type(list, i, field, text));
}
