// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Draft } from "@/service/contract/drafts";
import type {
  PendingWrite,
  TrackerSnapshot,
} from "@/service/contract/snapshot";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { toneFromColour } from "@/tracker/tone";
import type { TrackerSchema } from "@/tracker/types";
import { createJobForm } from "./controller.svelte";
import { snap as popupSnap } from "@@/test/helpers/popup";
import { must } from "@@/test/helpers/must";

const LABELS = [
  { label: "Saved", category: "Saved" },
  { label: "Applied", category: "Applied" },
  { label: "Offer", category: "Offer" },
];
const NOTE =
  "New status. It joins your list under Applied when you add the job.";

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  const base = popupSnap();
  return {
    ...base,
    schema: {
      ...must(base.schema),
      labels: [...LABELS],
      categories: [...SEED_CATEGORIES],
    },
    ...over,
  };
}
const listed = (label: string, category: string): TrackerSnapshot => {
  const s = snap();
  must(s.schema).labels.push({ label, category });
  return s;
};
const waiting: PendingWrite = {
  id: "q1",
  type: "setStatus",
  key: "other",
  label: "Phone screen",
  newUnder: "Applied",
  attempts: 1,
};
const draftOf = (over: Partial<Draft>): Draft => ({
  company: "Acme",
  title: "",
  link: "",
  linkEdited: false,
  status: "Saved",
  salary: "",
  notes: "",
  updatedAt: 1,
  ...over,
});

interface Options {
  state?: { snap: TrackerSnapshot | null };
  draft?: Draft | null;
  out?: unknown;
  shown?: () => TrackerSchema | null;
  prepare?: () => Promise<string | null>;
}

async function setup(o: Options = {}) {
  const state = o.state ?? { snap: snap() };
  const rpc = vi.fn(async () => o.out ?? { status: "done", result: null });
  const draft = {
    read: vi.fn(async () => o.draft ?? null),
    write: vi.fn<(d: Draft) => Promise<void>>(async () => {}),
    drop: vi.fn(async () => {}),
  };
  const ctl = createJobForm({
    rpc: rpc as never,
    snapshot: () => state.snap,
    draft,
    prefill: { link: "", status: "" },
    ...(o.shown ? { shown: o.shown } : {}),
    ...(o.prepare ? { prepare: o.prepare } : {}),
  });
  await ctl.init();
  return { ctl, rpc, draft, state };
}

/** The row the submit sent. */
async function sent(t: Awaited<ReturnType<typeof setup>>) {
  if (t.ctl.form.company === "") t.ctl.setField("company", "Acme");
  await t.ctl.submit();
  return (t.rpc.mock.calls.at(-1) as unknown[])[1] as Record<string, unknown>;
}

const written = (t: Awaited<ReturnType<typeof setup>>) => {
  t.ctl.flush();
  return must(t.draft.write.mock.calls.at(-1))[0];
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("the list the picker gets", () => {
  it("lists the tracker's statuses, offers No status and marks the current one", async () => {
    const { ctl } = await setup();
    expect(ctl.query.schema.labels).toEqual(LABELS);
    expect(ctl.query).toMatchObject({
      current: "Saved",
      none: true,
      extras: [],
    });
  });

  it("has a status that waits because of another job, and those only the sheet uses", async () => {
    const { ctl } = await setup({
      state: {
        snap: snap({ pending: [waiting], unknownLabels: ["Referred"] }),
      },
    });
    expect(ctl.query.schema.labels.at(-1)).toEqual({
      label: "Phone screen",
      category: "Applied",
    });
    expect(ctl.query.extras).toEqual([{ label: "Referred", category: "" }]);
  });

  it("takes the host's shown schema where it knows more than the snapshot", async () => {
    const s = snap();
    const host = {
      ...must(s.schema),
      labels: [...LABELS, { label: "In flight", category: "Offer" }],
    };
    const t = await setup({ state: { snap: s }, shown: () => host });
    expect(t.ctl.query.schema.labels).toBe(host.labels);
    t.ctl.pickStatus("In flight");
    expect((await sent(t)).newUnder).toBe("Offer");
  });

  it("is empty without a tracker", async () => {
    const { ctl } = await setup({ state: { snap: null } });
    expect(ctl.query.schema).toEqual({ labels: [], categories: [] });
    expect(ctl.newStatusNote).toBe("");
  });
});

describe("a new status", () => {
  it("is kept with its category, noted, coloured, and sent with the job", async () => {
    const t = await setup();
    t.ctl.pickStatus("Phone screen", "Applied");
    expect(t.ctl.form.status).toBe("Phone screen");
    expect(t.ctl.newUnder).toBe("Applied");
    expect(t.ctl.query.extras).toEqual([
      { label: "Phone screen", category: "Applied" },
    ]);
    expect(t.ctl.newStatusNote).toBe(NOTE);
    const applied = must(SEED_CATEGORIES.find((c) => c.name === "Applied"));
    expect(t.ctl.statusTone("Phone screen")).toEqual(
      toneFromColour(applied.color),
    );
    expect(t.rpc).not.toHaveBeenCalled();
    expect(await sent(t)).toMatchObject({
      status: "Phone screen",
      newUnder: "Applied",
    });
    expect(t.ctl.newUnder).toBeUndefined();
  });

  it("keeps its note while the job is added, also once the change waits", async () => {
    const state = $state({ snap: snap() });
    const t = await setup({ state });
    t.ctl.setField("company", "Stark");
    t.ctl.pickStatus("Phone screen", "Applied");
    const noted: string[] = [];
    t.rpc.mockImplementation(async () => {
      noted.push(t.ctl.newStatusNote);
      state.snap = snap({ pending: [waiting] });
      noted.push(t.ctl.newStatusNote);
      return { status: "done", result: null };
    });
    await t.ctl.submit();
    expect(noted).toEqual([NOTE, NOTE]);
    expect(t.ctl.newStatusNote).toBe("");
  });

  it("without categories is sent with an empty one, and the note names none", async () => {
    const s = snap();
    must(s.schema).categories = [];
    const t = await setup({ state: { snap: s } });
    t.ctl.pickStatus("Phone screen", "");
    expect(t.ctl.newStatusNote).toBe(
      "New status. It joins your list when you add the job.",
    );
    expect((await sent(t)).newUnder).toBe("");
  });

  it("takes the category of one the sheet uses already, instead of the sheet's bare entry", async () => {
    const t = await setup({
      state: { snap: snap({ unknownLabels: ["Referred"] }) },
    });
    t.ctl.pickStatus("Referred", "Offer");
    expect(t.ctl.query.extras).toEqual([
      { label: "Referred", category: "Offer" },
    ]);
  });

  it("is not sent, nor noted, for a listed status or one the sheet merely uses", async () => {
    for (const label of ["Offer", "Referred", ""]) {
      const t = await setup({
        state: { snap: snap({ unknownLabels: ["Referred"] }) },
      });
      t.ctl.pickStatus(label);
      expect(t.ctl.newStatusNote).toBe("");
      expect("newUnder" in (await sent(t))).toBe(false);
    }
  });

  it("that waits because of another job is sent with its category, without a note", async () => {
    const t = await setup({ state: { snap: snap({ pending: [waiting] }) } });
    t.ctl.pickStatus("Phone screen");
    expect(t.ctl.newStatusNote).toBe("");
    expect((await sent(t)).newUnder).toBe("Applied");
  });

  it("is still added when the other job's change is refused after the pick", async () => {
    const state = $state({ snap: snap({ pending: [waiting] }) });
    const t = await setup({ state });
    t.ctl.pickStatus("Phone screen");
    state.snap = snap();
    expect(t.ctl.newStatusNote).toBe(NOTE);
    expect((await sent(t)).newUnder).toBe("Applied");
  });

  it("keeps its category when picked again, and takes another one from an add row", async () => {
    const t = await setup();
    t.ctl.pickStatus("Phone screen", "Applied");
    t.ctl.pickStatus("phone screen");
    expect(t.ctl.newUnder).toBe("Applied");
    t.ctl.pickStatus("Phone screen", "Offer");
    expect(t.ctl.newUnder).toBe("Offer");
  });

  it("is forgotten by another pick and by Clear", async () => {
    const t = await setup();
    for (const forget of [
      () => t.ctl.pickStatus("Offer"),
      () => t.ctl.pickStatus(""),
      () => t.ctl.clear(),
      () => t.ctl.setField("status", "Applied"),
      () => t.ctl.addAnother(),
    ]) {
      t.ctl.pickStatus("Phone screen", "Applied");
      forget();
      expect(t.ctl.newUnder).toBeUndefined();
      expect(t.ctl.newStatusNote).toBe("");
    }
    expect("newUnder" in (await sent(t))).toBe(false);
  });

  it.each([
    ["a refused add", { status: "failed", error: { code: "Offline" } }],
    ["a duplicate", { status: "failed", error: { code: "Duplicate" } }],
  ])("stays in the form after %s", async (_name, out) => {
    const t = await setup({ out });
    t.ctl.pickStatus("Phone screen", "Applied");
    await sent(t);
    expect(t.ctl.form.status).toBe("Phone screen");
    expect(t.ctl.newUnder).toBe("Applied");
    expect(written(t).newUnder).toBe("Applied");
  });
});

describe("a pick while the add is under way", () => {
  it("does not change what is sent", async () => {
    let allow: (v: null) => void = () => {};
    const t = await setup({
      prepare: () => new Promise<null>((resolve) => (allow = resolve)),
    });
    t.ctl.setField("company", "Acme");
    t.ctl.pickStatus("Phone screen", "Applied");
    const adding = t.ctl.submit();
    t.ctl.pickStatus("Offer");
    allow(null);
    await adding;
    expect((t.rpc.mock.calls.at(-1) as unknown[])[1]).toMatchObject({
      status: "Phone screen",
      newUnder: "Applied",
    });
  });
});

describe("the draft of a new status", () => {
  it("stores the category, and no key without one", async () => {
    const t = await setup();
    t.ctl.pickStatus("Phone screen", "Applied");
    expect(written(t)).toMatchObject({
      status: "Phone screen",
      newUnder: "Applied",
    });
    t.ctl.pickStatus("Offer");
    expect("newUnder" in written(t)).toBe(false);
  });

  it.each(["Applied", ""])(
    "brings back a new status under %j",
    async (newUnder) => {
      const t = await setup({
        draft: draftOf({ status: "Phone screen", newUnder }),
      });
      expect(t.ctl.form.status).toBe("Phone screen");
      expect(t.ctl.newUnder).toBe(newUnder);
    },
  );

  it("drops the category of a status that is in the list by now", async () => {
    const t = await setup({
      state: { snap: listed("Phone screen", "Offer") },
      draft: draftOf({ status: "phone  screen", newUnder: "Applied" }),
    });
    expect(t.ctl.form.status).toBe("Phone screen");
    expect(t.ctl.newUnder).toBeUndefined();
  });

  it("keeps the category of one that only waits: that change may still be refused", async () => {
    const state = $state({ snap: snap({ pending: [waiting] }) });
    const t = await setup({
      state,
      draft: draftOf({ status: "phone  screen", newUnder: "Offer" }),
    });
    expect(t.ctl.form.status).toBe("Phone screen");
    expect(t.ctl.newStatusNote).toBe("");
    state.snap = snap();
    expect(t.ctl.newStatusNote).toBe(NOTE);
    expect((await sent(t)).newUnder).toBe("Applied");
  });

  it("empties a status that is not listed and has no category", async () => {
    const t = await setup({ draft: draftOf({ status: "Gone" }) });
    expect(t.ctl.form.status).toBe("");
  });

  it("keeps the category of a new status that the sheet uses already", async () => {
    const t = await setup({
      state: { snap: { ...snap(), unknownLabels: ["Referred"] } },
      draft: draftOf({ status: "Referred", newUnder: "Applied" }),
    });
    expect(t.ctl.form.status).toBe("Referred");
    expect(t.ctl.newStatusNote).toBe(NOTE);
    expect((await sent(t)).newUnder).toBe("Applied");
  });

  it("keeps a status that the sheet uses but does not list", async () => {
    const t = await setup({
      state: { snap: { ...snap(), unknownLabels: ["Ghosted"] } },
      draft: draftOf({ status: "ghosted" }),
    });
    expect(t.ctl.form.status).toBe("Ghosted");
    expect(t.ctl.newStatusNote).toBe("");
  });

  it("forgets the last one when there is no draft the next time", async () => {
    const t = await setup();
    t.ctl.pickStatus("Phone screen", "Applied");
    await t.ctl.init();
    expect(t.ctl.form.status).toBe("Saved");
    expect(t.ctl.newUnder).toBeUndefined();
  });
});
