// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Draft } from "@/service/contract/drafts";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { toneFromColour } from "@/tracker/tone";
import type { TrackerRow } from "@/tracker/types";
import { listStatuses } from "@/ui/statuses/options";
import { createJobForm, rowRefOf } from "./controller.svelte";
import type { DraftAdapter } from "./types";
import { until } from "@@/test/helpers/until";

const LABELS = [
  { label: "Saved", category: "" },
  { label: "Applied", category: "" },
];

function row(over: Partial<TrackerRow> = {}): TrackerRow {
  return {
    ref: { key: "k", rowNumber: 2 },
    company: "Acme",
    title: "Dev",
    status: ["Applied"],
    addedOn: "2026-10-30",
    extra: {},
    ...over,
  };
}

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My tracker", id: "sheet1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: LABELS,
      categories: [],
    },
    rows: [],
    unknownLabels: [],
    readOnly: false,
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    ...over,
  };
}

interface Services {
  rpc: ReturnType<typeof vi.fn>;
  draft: DraftAdapter;
  prefill: { link: string; status: string };
  onSubmitted: ReturnType<typeof vi.fn>;
  prepare?: () => Promise<string | null> | null;
  keepDraft?: () => boolean;
}

function setup(
  over: Partial<Services> = {},
  s: TrackerSnapshot | null = snap(),
) {
  const services: Services = {
    rpc: vi.fn(async () => ({ status: "done", result: null })),
    draft: {
      read: vi.fn(async () => null),
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    prefill: { link: "https://x.test/job", status: "" },
    onSubmitted: vi.fn(),
    ...over,
  };
  const ctl = createJobForm({
    rpc: services.rpc as never,
    snapshot: () => s,
    draft: services.draft,
    prefill: services.prefill,
    onSubmitted: services.onSubmitted as never,
    ...(services.prepare ? { prepare: services.prepare } : {}),
    ...(services.keepDraft ? { keepDraft: services.keepDraft } : {}),
  });
  return { ctl, services };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("prefill", () => {
  it("prefills the link and the default status", async () => {
    const { ctl } = setup();
    await ctl.init();
    expect(ctl.form.link).toBe("https://x.test/job");
    expect(ctl.form.status).toBe("Saved");
    expect(ctl.query.schema.labels).toEqual(LABELS);
  });

  it("restores an edited-link draft as is", async () => {
    const d: Draft = {
      company: "C",
      title: "T",
      link: "https://mine.test/",
      linkEdited: true,
      status: "Applied",
      salary: "1",
      notes: "n",
      updatedAt: 1,
    };
    const { ctl } = setup({
      draft: {
        read: vi.fn(async () => d),
        write: vi.fn(),
        drop: vi.fn(),
      },
    });
    await ctl.init();
    expect(ctl.form).toMatchObject({
      company: "C",
      link: "https://mine.test/",
      status: "Applied",
    });
  });

  it("an untouched link in a draft follows the tab", async () => {
    const d: Draft = {
      company: "C",
      title: "",
      link: "https://old.test/",
      linkEdited: false,
      status: "",
      salary: "",
      notes: "",
      updatedAt: 1,
    };
    const { ctl } = setup({
      draft: {
        read: vi.fn(async () => d),
        write: vi.fn(),
        drop: vi.fn(),
      },
    });
    await ctl.init();
    expect(ctl.form.company).toBe("C");
    expect(ctl.form.link).toBe("https://x.test/job");
    expect(ctl.form.status).toBe("");
  });
});

describe("drafts", () => {
  it("writes once, 200 ms after the last edit", async () => {
    const { ctl, services } = setup();
    await ctl.init();
    ctl.setField("company", "A");
    vi.advanceTimersByTime(100);
    ctl.setField("company", "Ac");
    vi.advanceTimersByTime(199);
    expect(services.draft.write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(services.draft.write).toHaveBeenCalledTimes(1);
    expect(services.draft.write).toHaveBeenCalledWith(
      expect.objectContaining({ company: "Ac", linkEdited: false }),
    );
  });

  it("editing the link marks it edited", async () => {
    const { ctl, services } = setup();
    await ctl.init();
    ctl.setField("link", "");
    ctl.flush();
    expect(services.draft.write).toHaveBeenCalledWith(
      expect.objectContaining({ link: "", linkEdited: true }),
    );
  });

  it("flush writes at once and cancels the timer", async () => {
    const { ctl, services } = setup();
    await ctl.init();
    ctl.setField("notes", "n");
    ctl.flush();
    vi.advanceTimersByTime(500);
    expect(services.draft.write).toHaveBeenCalledTimes(1);
  });

  it("clear resets the form and drops the draft", async () => {
    const { ctl, services } = setup();
    await ctl.init();
    ctl.setField("company", "A");
    ctl.setField("link", "x");
    ctl.clear();
    vi.advanceTimersByTime(500);
    expect(ctl.form).toMatchObject({
      company: "",
      link: "https://x.test/job",
      status: "Saved",
    });
    expect(services.draft.drop).toHaveBeenCalled();
    expect(services.draft.write).not.toHaveBeenCalled();
  });
});

describe("duplicate", () => {
  const rows = [row()];

  it("shows the line and blocks adding", async () => {
    const { ctl, services } = setup({}, snap({ rows }));
    await ctl.init();
    ctl.setField("company", " acme ");
    ctl.setField("title", "dev");
    expect(ctl.status).toEqual({
      kind: "duplicate",
      text: "Already in tracker: Applied · added 30 Oct",
    });
    expect(ctl.canSubmit).toBe(false);
    await ctl.submit();
    expect(services.rpc).not.toHaveBeenCalled();
  });

  it("duplicateRow carries the row's label, tone and date; null without a match", async () => {
    const { ctl } = setup({}, snap({ rows }));
    await ctl.init();
    expect(ctl.duplicateRow).toBeNull();
    ctl.setField("company", "Acme");
    ctl.setField("title", "Dev");
    expect(ctl.duplicateRow).toEqual({
      label: "Applied",
      tone: null,
      added: "30 Oct",
    });
    ctl.setField("title", "Other");
    expect(ctl.duplicateRow).toBeNull();
  });

  it("derives tones from the sheet colour of the label's category, neutral otherwise", async () => {
    const coloured = snap({ rows });
    const schema = coloured.schema;
    if (!schema) throw new Error("no schema");
    schema.labels = [
      { label: "Applied", category: "Interviewing" },
      { label: "Offer", category: "Offer" },
    ];
    schema.categories = [
      { name: "Interviewing", color: "#B6D7A8", meaning: "" },
      { name: "Offer", color: null, meaning: "" },
    ];
    const { ctl } = setup({}, coloured);
    await ctl.init();
    expect(ctl.statusTone("Applied")).toEqual(toneFromColour("#B6D7A8"));
    // The name "Offer" is no longer green: no sheet colour, no tone.
    expect(ctl.statusTone("Offer")).toBeNull();
    expect(ctl.statusTone("Unknown")).toBeNull();
    expect(ctl.statusTone("")).toBeNull();
    ctl.setField("company", "Acme");
    ctl.setField("title", "Dev");
    expect(ctl.duplicateRow?.tone).toEqual(toneFromColour("#B6D7A8"));
  });

  it("the picker groups a label under its sheet category; In progress when unknown or without one", async () => {
    const s = snap({ rows });
    const schema = s.schema;
    if (!schema) throw new Error("no schema");
    schema.labels = [
      { label: "Applied", category: "Active" },
      { label: "Saved", category: "" },
      { label: "Offer", category: "Offer" },
    ];
    schema.categories = [...SEED_CATEGORIES];
    const { ctl } = setup({}, s);
    await ctl.init();
    const groups = Object.fromEntries(
      listStatuses({ ...ctl.query, text: "" }).rows.flatMap((r) =>
        r.kind === "status" ? [[r.label, r.group]] : [],
      ),
    );
    expect(groups).toEqual({
      Offer: "Offer",
      Applied: "In progress",
      Saved: "In progress",
    });
  });

  it("a row without status or date: duplicateRow has an empty label, no tone, no date; the line stays plain", async () => {
    const { ctl } = setup(
      {},
      snap({ rows: [row({ status: [], addedOn: undefined })] }),
    );
    await ctl.init();
    ctl.setField("company", "Acme");
    ctl.setField("title", "Dev");
    expect(ctl.duplicateRow).toEqual({ label: "", tone: null, added: "" });
    expect(ctl.status.text).toBe("Already in tracker");
  });

  it("an empty title does not match a titled row", async () => {
    const { ctl } = setup({}, snap({ rows }));
    await ctl.init();
    ctl.setField("company", "Acme");
    expect(ctl.status.kind).toBe("idle");
    expect(ctl.canSubmit).toBe(true);
  });
});

describe("submit", () => {
  async function ready(over: Partial<Services> = {}) {
    const r = setup(over);
    await r.ctl.init();
    return r;
  }

  it("trims and omits empty optional fields; title is kept", async () => {
    const { ctl, services } = await ready();
    ctl.setField("company", "  Acme ");
    ctl.setField("link", " ");
    ctl.setField("status", "");
    ctl.setField("notes", " hi ");
    await ctl.submit();
    expect(services.rpc).toHaveBeenCalledWith("tracker.insertRow", {
      company: "Acme",
      title: "",
      notes: "hi",
    });
  });

  it("sends every field", async () => {
    const { ctl, services } = await ready();
    ctl.setField("company", "A");
    ctl.setField("title", "T");
    ctl.setField("salary", "10");
    await ctl.submit();
    expect(services.rpc).toHaveBeenCalledWith("tracker.insertRow", {
      company: "A",
      title: "T",
      link: "https://x.test/job",
      status: "Saved",
      salary: "10",
    });
  });

  it("does not submit without a company", async () => {
    const { ctl, services } = await ready();
    ctl.setField("company", "  ");
    expect(ctl.canSubmit).toBe(false);
    await ctl.submit();
    expect(services.rpc).not.toHaveBeenCalled();
  });

  it("shows Adding… while running", async () => {
    let finish: (v: unknown) => void = () => {};
    let rpcCalled = false;
    const { ctl } = await ready({
      rpc: vi.fn(() => {
        rpcCalled = true;
        return new Promise((r) => (finish = r));
      }) as never,
    });
    ctl.setField("company", "A");
    const p = ctl.submit();
    expect(ctl.status).toEqual({ kind: "adding", text: "Adding…" });
    expect(ctl.canSubmit).toBe(false);
    await until(() => expect(rpcCalled).toBe(true));
    finish({ status: "done", result: null });
    await p;
    expect(ctl.status.kind).toBe("added");
  });

  it("done clears the form, drops the draft and names the tracker", async () => {
    const { ctl, services } = await ready();
    ctl.setField("company", "A");
    await ctl.submit();
    expect(ctl.status).toEqual({
      kind: "added",
      text: "Added to My tracker.",
    });
    expect(ctl.form.company).toBe("");
    expect(ctl.form.link).toBe("https://x.test/job");
    expect(services.draft.drop).toHaveBeenCalled();
  });

  it("queued clears the form with its own message", async () => {
    const { ctl, services } = await ready({
      rpc: vi.fn(async () => ({
        status: "queued",
        error: { code: "Offline", message: "x" },
      })) as never,
    });
    ctl.setField("company", "A");
    await ctl.submit();
    expect(ctl.status).toEqual({
      kind: "queued",
      text: "Saved here. It will be added when the tracker is reachable.",
    });
    expect(ctl.form.company).toBe("");
    expect(services.draft.drop).toHaveBeenCalled();
  });

  it("queued because of the file says what is wrong with it, and is no draft any more", async () => {
    const { ctl, services } = await ready({
      keepDraft: () => true,
      rpc: vi.fn(async () => ({
        status: "queued",
        error: {
          code: "FileProblem",
          message: "Can't use “Jobs.xlsx”: another program is using it.",
        },
      })) as never,
    });
    ctl.setField("company", "A");
    await ctl.submit();
    expect(ctl.status).toEqual({
      kind: "queued",
      text: "Saved here. Can't use “Jobs.xlsx”: another program is using it. The job will be added when the file can be used again.",
    });
    expect(services.draft.drop).toHaveBeenCalled();
  });

  it("failed Duplicate shows the duplicate line and keeps the form", async () => {
    const { ctl } = await ready({
      rpc: vi.fn(async () => ({
        status: "failed",
        error: { code: "Duplicate", message: "dup" },
      })) as never,
    });
    ctl.setField("company", "A");
    await ctl.submit();
    expect(ctl.status).toEqual({
      kind: "duplicate",
      text: "Already in tracker",
    });
    expect(ctl.form.company).toBe("A");
  });

  it("another failure shows the reason and allows retry", async () => {
    const { ctl, services } = await ready({
      rpc: vi.fn(async () => ({
        status: "failed",
        error: { code: "Forbidden", message: "no" },
      })) as never,
    });
    ctl.setField("company", "A");
    await ctl.submit();
    expect(ctl.status.kind).toBe("failed");
    expect(ctl.status.text).toMatch(/Google refused access/);
    expect(ctl.form.company).toBe("A");
    expect(services.draft.write).toHaveBeenCalled();
    expect(ctl.canSubmit).toBe(true);
  });

  it("a thrown rpc error is a failure", async () => {
    const { ctl } = await ready({
      rpc: vi.fn(async () => {
        throw new Error("boom");
      }) as never,
    });
    ctl.setField("company", "A");
    await ctl.submit();
    expect(ctl.status.kind).toBe("failed");
  });

  it("editing a field clears a finished status", async () => {
    const { ctl } = await ready();
    ctl.setField("company", "A");
    await ctl.submit();
    ctl.setField("company", "B");
    expect(ctl.status.kind).toBe("idle");
  });
});

describe("a finished draft never comes back", () => {
  it("pagehide with no edits writes nothing", async () => {
    const { ctl, services } = setup();
    await ctl.init();
    ctl.flush();
    expect(services.draft.write).not.toHaveBeenCalled();
  });

  it("pagehide during adding writes nothing; the draft is dropped first", async () => {
    let finish: (v: unknown) => void = () => {};
    const order: string[] = [];
    const { ctl, services } = setup({
      rpc: vi.fn(() => {
        order.push("rpc");
        return new Promise((r) => (finish = r));
      }) as never,
      draft: {
        read: vi.fn(async () => null),
        write: vi.fn(async () => {}),
        drop: vi.fn(async () => {
          order.push("drop");
        }),
      },
    });
    await ctl.init();
    ctl.setField("company", "A");
    const p = ctl.submit();
    ctl.flush();
    vi.advanceTimersByTime(500);
    await until(() => expect(order).toEqual(["drop", "rpc"]));
    ctl.flush();
    finish({ status: "done", result: null });
    await p;
    expect(services.draft.write).not.toHaveBeenCalled();
  });

  it("pagehide after success or Clear writes nothing", async () => {
    const { ctl, services } = setup();
    await ctl.init();
    ctl.setField("company", "A");
    await ctl.submit();
    ctl.flush();
    ctl.setField("company", "B");
    ctl.clear();
    ctl.flush();
    expect(services.draft.write).not.toHaveBeenCalled();
  });

  it("a failed add saves the draft again", async () => {
    const { ctl, services } = setup({
      rpc: vi.fn(async () => ({
        status: "failed",
        error: { code: "Offline", message: "x" },
      })) as never,
    });
    await ctl.init();
    ctl.setField("company", "A");
    await ctl.submit();
    expect(services.draft.write).toHaveBeenCalledWith(
      expect.objectContaining({ company: "A" }),
    );
  });

  it("a restored status missing from the labels becomes empty", async () => {
    const d: Draft = {
      company: "C",
      title: "",
      link: "",
      linkEdited: true,
      status: "Gone",
      salary: "",
      notes: "",
      updatedAt: 1,
    };
    const { ctl } = setup({
      draft: {
        read: vi.fn(async () => d),
        write: vi.fn(),
        drop: vi.fn(),
      },
    });
    await ctl.init();
    expect(ctl.form.status).toBe("");
  });
});

describe("notes", () => {
  it("notes stay closed until asked, restored notes open them, Clear closes", async () => {
    const draft: Draft = {
      company: "A",
      title: "",
      link: "",
      linkEdited: false,
      status: "",
      salary: "",
      notes: "hi",
      updatedAt: 1,
    };
    const a = setup();
    await a.ctl.init();
    expect(a.ctl.notesOpen).toBe(false);
    a.ctl.openNotes();
    expect(a.ctl.notesOpen).toBe(true);
    a.ctl.clear();
    expect(a.ctl.notesOpen).toBe(false);

    const b = setup({
      draft: {
        read: vi.fn(async () => draft),
        write: vi.fn(async () => {}),
        drop: vi.fn(async () => {}),
      },
    });
    await b.ctl.init();
    expect(b.ctl.notesOpen).toBe(true);
  });
});

describe("hooks", () => {
  it("onSubmitted gets the trimmed row for done and queued, not for a failure", async () => {
    for (const [status, called] of [
      ["done", 1],
      ["queued", 1],
      ["failed", 0],
    ] as const) {
      const { ctl, services } = setup({
        rpc: vi.fn(async () => ({
          status,
          result: null,
          error: { code: "Offline", message: "x" },
        })),
      });
      await ctl.init();
      ctl.setField("company", " Acme ");
      const r = await ctl.submit();
      expect(services.onSubmitted).toHaveBeenCalledTimes(called);
      expect(r === null).toBe(called === 0);
      if (called) {
        expect(services.onSubmitted).toHaveBeenCalledWith(
          expect.objectContaining({ company: "Acme" }),
        );
        expect(r?.outcome.status).toBe(status);
      }
    }
  });

  it("rowRefOf returns the ref of a done outcome only", () => {
    const ref = { key: "k", rowNumber: 3 };
    expect(rowRefOf({ status: "done", result: ref })).toEqual(ref);
    expect(rowRefOf({ status: "done", result: null })).toBeNull();
    expect(rowRefOf({ status: "done", result: { key: 1 } })).toBeNull();
  });

  it("an explicit prefill status wins over the sheet default; Clear and addAnother restore it", async () => {
    const { ctl } = setup({ prefill: { link: "", status: "Applied" } });
    await ctl.init();
    expect(ctl.form.status).toBe("Applied");
    ctl.setField("status", "Saved");
    ctl.addAnother();
    expect(ctl.form.status).toBe("Applied");
  });
});

describe("a host that must ask before it can add", () => {
  function asking(
    answer: () => Promise<string | null> | null,
    status = "done",
  ) {
    const order: string[] = [];
    const write = vi.fn<DraftAdapter["write"]>(async () => {
      order.push("write");
    });
    const s = setup({
      rpc: vi.fn(async () => {
        order.push("rpc");
        return status === "done"
          ? { status, result: null }
          : { status, error: { code: "FileProblem", message: "In use" } };
      }),
      draft: {
        read: vi.fn(async () => null),
        write,
        drop: vi.fn(async () => void order.push("drop")),
      },
      prepare: () => {
        order.push("ask");
        return answer();
      },
      keepDraft: () => true,
    });
    return { ...s, order, write };
  }

  it("stores what was typed, asks inside the click, adds, and only then drops the draft", async () => {
    const { ctl, order, write } = asking(async () => null);
    await ctl.init();
    ctl.setField("company", "Acme");
    const added = ctl.submit();
    expect(order).toEqual(["write", "ask"]);
    expect(write.mock.calls[0]?.[0].company).toBe("Acme");
    expect(ctl.status.kind).toBe("adding");
    await added;
    expect(order).toEqual(["write", "ask", "rpc", "drop"]);
    expect(ctl.status.kind).toBe("added");
  });

  it("a refusal fails the add with its text and keeps form and draft", async () => {
    const { ctl, order, services } = asking(async () => "Needs access.");
    await ctl.init();
    ctl.setField("company", "Acme");
    expect(await ctl.submit()).toBeNull();
    expect(ctl.status).toEqual({ kind: "failed", text: "Needs access." });
    expect(ctl.form.company).toBe("Acme");
    expect(services.rpc).not.toHaveBeenCalled();
    expect(order).not.toContain("drop");
    expect(ctl.canSubmit).toBe(true);
  });

  it("a failed save keeps the draft too; nothing to ask goes straight on", async () => {
    const { ctl, order } = asking(() => null, "failed");
    await ctl.init();
    ctl.setField("company", "Acme");
    await ctl.submit();
    expect(ctl.status).toEqual({ kind: "failed", text: "In use" });
    expect(order).toEqual(["write", "ask", "rpc", "write"]);
  });
});
