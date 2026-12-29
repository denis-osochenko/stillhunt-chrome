// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeFileServices } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";
import { createJobForm, type JobFormDeps } from "./controller.svelte";
import JobForm from "./JobForm.svelte";

afterEach(cleanup);

const NAME = "Jobs.xlsx";
const REFUSED = `Chrome didn't allow access to “${NAME}”. Nothing was added.`;

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "excel",
    source: { name: NAME, id: "f1" },
    schema: null,
    rows: [],
    unknownLabels: [],
    readOnly: false,
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    ...over,
  };
}
const noAccess = () =>
  snap({ readOnly: true, error: { code: "FileAccess", message: "x" } });

function setup(
  s: () => TrackerSnapshot,
  over: {
    allow?: (id: string) => Promise<boolean>;
    rpc?: (method: string) => Promise<unknown>;
  } = {},
) {
  const log: string[] = [];
  const allow = vi.fn((id: string) => {
    log.push("allow");
    return (over.allow ?? (async () => true))(id);
  });
  const rpc = vi.fn(async (method: string) => {
    log.push(method);
    return over.rpc ? over.rpc(method) : { status: "done", result: null };
  });
  const draft = {
    read: async () => null,
    write: vi.fn(async () => {
      log.push("write");
    }),
    drop: vi.fn(async () => {
      log.push("drop");
    }),
  };
  const ctl = createJobForm({
    rpc: rpc as unknown as JobFormDeps["rpc"],
    snapshot: s,
    draft,
    prefill: { link: "", status: "" },
    files: fakeFileServices({ allow }),
  });
  return { ctl, rpc, allow, draft, log };
}

describe("adding without access to the file", () => {
  it("asks for access first, inside the call, then adds", async () => {
    const t = setup(noAccess);
    await t.ctl.init();
    t.ctl.setField("company", "Acme");
    const done = t.ctl.submit();
    // Synchronously: the click's activation is still there.
    expect(t.allow).toHaveBeenCalledWith("f1");
    expect(t.log[0]).toBe("allow");
    await done;
    expect(t.rpc).toHaveBeenCalledWith("tracker.insertRow", {
      company: "Acme",
      title: "",
    });
    expect(t.ctl.status).toEqual({ kind: "added", text: `Added to ${NAME}.` });
  });

  it("refused: a failed status, nothing sent, every field kept", async () => {
    for (const allow of [
      async () => false,
      async () => Promise.reject(new Error("no activation")),
    ]) {
      const t = setup(noAccess, { allow });
      await t.ctl.init();
      t.ctl.setField("company", "Acme");
      t.ctl.setField("title", "Dev");
      t.ctl.setField("notes", "call");
      await t.ctl.submit();
      expect(t.ctl.status).toEqual({ kind: "failed", text: REFUSED });
      expect(t.rpc).not.toHaveBeenCalled();
      expect(t.draft.drop).not.toHaveBeenCalled();
      expect(t.ctl.form.company).toBe("Acme");
      expect(t.ctl.form.title).toBe("Dev");
      expect(t.ctl.form.notes).toBe("call");
      expect(t.ctl.canSubmit).toBe(true);
    }
  });

  it("keeps the draft stored while Chrome's question is open", async () => {
    let answer: (v: boolean) => void = () => {};
    const t = setup(noAccess, {
      allow: () => new Promise<boolean>((r) => (answer = r)),
    });
    await t.ctl.init();
    t.ctl.setField("company", "Acme");
    const done = t.ctl.submit();
    expect(t.draft.write).toHaveBeenCalledWith(
      expect.objectContaining({ company: "Acme" }),
    );
    expect(t.ctl.canSubmit).toBe(false);
    answer(true);
    await done;
    expect(t.log).toEqual(["allow", "write", "drop", "tracker.insertRow"]);
  });

  it("Try again asks again inside its click", async () => {
    let n = 0;
    const t = setup(noAccess, { allow: async () => ++n > 1 });
    await t.ctl.init();
    render(JobForm, { props: { ctl: t.ctl } });
    await fireEvent.input(screen.getByLabelText("Company"), {
      target: { value: "Acme" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    await until(() => expect(screen.getByText(REFUSED)).toBeTruthy());
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await until(() => expect(t.ctl.status.kind).toBe("added"));
    expect(t.allow).toHaveBeenCalledTimes(2);
  });

  it("a write that finds access gone says so", async () => {
    const t = setup(() => snap(), {
      rpc: async () => ({
        status: "failed",
        error: { code: "FileAccess", message: "x" },
      }),
    });
    await t.ctl.init();
    t.ctl.setField("company", "Acme");
    await t.ctl.submit();
    expect(t.ctl.status).toEqual({ kind: "failed", text: REFUSED });
  });

  it("does not ask with access, or for a Google sheet", async () => {
    for (const s of [snap(), snap({ backend: "google-sheets" })]) {
      const t = setup(() => s);
      await t.ctl.init();
      t.ctl.setField("company", "Acme");
      await t.ctl.submit();
      expect(t.allow).not.toHaveBeenCalled();
      expect(t.rpc).toHaveBeenCalledTimes(1);
    }
  });
});

describe("an add whose answer is lost", () => {
  it("reads the file again, and a retry ends in the duplicate notice", async () => {
    let current = $state(snap());
    let rows = 0;
    const t = setup(() => current, {
      rpc: async (method) => {
        if (method === "tracker.insertRow") {
          rows++;
          throw new Error("the message port closed");
        }
        current = snap({
          rows: [
            {
              ref: { key: "k", rowNumber: 2 },
              company: "Acme",
              title: "",
              status: [],
              extra: {},
            },
          ],
        });
        return current;
      },
    });
    await t.ctl.init();
    t.ctl.setField("company", "Acme");
    await t.ctl.submit();
    expect(t.rpc).toHaveBeenCalledWith("tracker.load", undefined);
    await t.ctl.submit();
    expect(rows).toBe(1);
    expect(t.ctl.form.company).toBe("Acme");
  });

  it("a Google sheet is not read again", async () => {
    const t = setup(() => snap({ backend: "google-sheets" }), {
      rpc: async () => Promise.reject(new Error("lost")),
    });
    await t.ctl.init();
    t.ctl.setField("company", "Acme");
    await t.ctl.submit();
    expect(t.rpc).toHaveBeenCalledTimes(1);
  });
});
