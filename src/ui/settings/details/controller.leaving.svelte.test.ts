// @vitest-environment happy-dom
import { flushSync } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  applyDetailChange,
  type Detail,
  type DetailChange,
} from "@/tracker/details";
import { must } from "@@/test/helpers/must";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import { createDetails } from "./controller.svelte";

const d = (name: string, value = "") => ({ name, value });
const DONE: WriteOutcome = { status: "done", result: null };

let stop = () => {};
afterEach(() => stop());

/** The controller on a worker that makes a change once its answer is released. */
function make(details: Detail[]) {
  let stored = settingsSnap({ details, loadedAt: 1 });
  const prop = $state.raw(stored);
  const waiting: ((
    over?: Partial<TrackerSnapshot>,
    o?: WriteOutcome,
  ) => void)[] = [];
  const sent: unknown[] = [];
  const rpc = vi.fn((method: string, params: { change: DetailChange }) => {
    sent.push(params.change ?? method);
    return new Promise((resolve) => {
      waiting.push((over = {}, outcome = DONE) => {
        stored = settingsSnap({
          details: applyDetailChange(stored.details ?? [], params.change),
          loadedAt: (stored.loadedAt ?? 0) + 1,
          ...over,
        });
        resolve(outcome);
      });
    });
  });
  let ctl!: ReturnType<typeof createDetails>;
  stop = $effect.root(() => {
    ctl = createDetails({
      rpc: rpc as never,
      snapshot: () => prop,
      readSnapshot: async () => stored,
      focus: () => {},
    });
  });
  flushSync();
  /** Lets the worker answer change `n`. */
  const answer = async (
    n: number,
    over?: Partial<TrackerSnapshot>,
    outcome?: WriteOutcome,
  ) => {
    await until(() => expect(waiting.length).toBeGreaterThan(n));
    must(waiting[n])(over, outcome);
    await new Promise((r) => setTimeout(r, 0));
  };
  const edit = (id: number, field: "name" | "value", text: string) => {
    ctl.type(id, field, text);
    ctl.commit(id, field, "enter");
  };
  const idOf = (name: string) => must(ctl.rows.find((r) => r.name === name)).id;
  return { ctl, sent, answer, edit, idOf };
}

const phone = { kind: "setValue", name: "Phone", value: "9" };

describe("controller: the section is left while changes wait their turn", () => {
  it("still saves the value of a detail that is added meanwhile", async () => {
    const t = make([d("Phone", "1")]);
    t.edit(t.idOf("Phone"), "value", "9");
    t.ctl.add();
    const id = must(t.ctl.rows.at(-1)).id;
    t.edit(id, "name", "GitHub");
    t.edit(id, "value", "octo");
    stop();
    for (const n of [0, 1, 2]) await t.answer(n);
    expect(t.sent).toEqual([
      phone,
      { kind: "add", name: "GitHub", value: "" },
      { kind: "setValue", name: "GitHub", value: "octo" },
    ]);
  });

  it("still saves the value of a detail that is renamed meanwhile, and removes it", async () => {
    const t = make([d("Phone", "1"), d("Email", "a")]);
    const id = t.idOf("Email");
    t.edit(t.idOf("Phone"), "value", "9");
    t.edit(id, "name", "Mail");
    t.edit(id, "value", "77");
    t.ctl.remove(id);
    stop();
    for (const n of [0, 1, 2, 3]) await t.answer(n);
    expect(t.sent).toEqual([
      phone,
      { kind: "rename", name: "Email", to: "Mail" },
      { kind: "setValue", name: "Mail", value: "77" },
      { kind: "remove", name: "Mail" },
    ]);
  });

  it("sends nothing to another tracker that is connected by then", async () => {
    const t = make([d("Phone", "1"), d("Email", "a")]);
    t.edit(t.idOf("Phone"), "value", "9");
    t.edit(t.idOf("Email"), "value", "b");
    stop();
    await t.answer(0, { source: { name: "Other", id: "sheet2" } });
    expect(t.sent).toEqual([phone]);
  });

  it("leaves a refusal unacknowledged for the next visit", async () => {
    const t = make([d("Phone", "1")]);
    t.edit(t.idOf("Phone"), "value", "9");
    stop();
    const error = { code: "Offline", message: "offline" } as const;
    await t.answer(
      0,
      {
        failed: [
          {
            id: "q0",
            type: "changeDetails",
            key: "",
            company: "Email",
            error: { code: "RowNotFound", message: "gone" },
            at: 1,
          },
        ],
      },
      { status: "queued", error, id: "q1" },
    );
    expect(t.sent).toEqual([phone]);
  });
});
