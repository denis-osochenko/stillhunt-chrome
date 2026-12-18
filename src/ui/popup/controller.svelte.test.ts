// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Draft } from "../../service/drafts";
import type { TrackerSnapshot } from "../../service/snapshot";
import { toneFromColour } from "../../tracker/tone";
import type { TrackerRow } from "../../tracker/types";
import { createPopup } from "./controller.svelte";
import type { PopupServices } from "./services";

const LABELS = [
  { label: "Saved", category: "" },
  { label: "Applied", category: "" },
];

function row(over: Partial<TrackerRow> = {}): TrackerRow {
  return {
    ref: { key: "k", index: 0 } as never,
    company: "Acme",
    title: "Dev",
    status: ["Applied"],
    addedOn: "2026-10-30",
    extra: {},
    ...over,
  };
}

export function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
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

function setup(
  over: Partial<PopupServices> = {},
  s: TrackerSnapshot | null = snap(),
) {
  let push: (s: TrackerSnapshot) => void = () => {};
  const services: PopupServices = {
    rpc: vi.fn(async () => ({ status: "done", result: null })) as never,
    snapshots: {
      read: vi.fn(async () => s),
      subscribe: vi.fn((cb) => {
        push = cb;
        return () => {};
      }),
    },
    activeTab: vi.fn(async () => ({ id: 7, url: "https://x.test/job" })),
    drafts: {
      read: vi.fn(async () => null),
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
  const ctl = createPopup(services);
  return { ctl, services, push: (x: TrackerSnapshot) => push(x) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("view order", () => {
  it("is loading until init settles", async () => {
    const { ctl } = setup();
    expect(ctl.view).toBe("loading");
    await ctl.init();
    expect(ctl.view).toBe("form");
  });

  it("no snapshot or no backend is setup", async () => {
    const a = setup(
      {
        rpc: vi.fn(async () => {
          throw new Error("NotConfigured");
        }) as never,
      },
      null,
    );
    await a.ctl.init();
    expect(a.ctl.view).toBe("setup");
    const b = setup({}, snap({ backend: null }));
    await b.ctl.init();
    expect(b.ctl.view).toBe("setup");
  });

  it("no stored copy asks the worker once", async () => {
    const loaded = snap({ readOnly: true });
    const { ctl, services } = setup(
      { rpc: vi.fn(async () => loaded) as never },
      null,
    );
    await ctl.init();
    expect(services.rpc).toHaveBeenCalledWith("tracker.load", undefined);
    expect(ctl.view).toBe("readonly");
  });

  it("AuthExpired is signin, before readonly", async () => {
    const { ctl } = setup(
      {},
      snap({
        readOnly: true,
        error: { code: "AuthExpired", message: "x" },
      }),
    );
    await ctl.init();
    expect(ctl.view).toBe("signin");
  });

  it("read-only is readonly; other load errors keep the form", async () => {
    const a = setup({}, snap({ readOnly: true }));
    await a.ctl.init();
    expect(a.ctl.view).toBe("readonly");
    const b = setup({}, snap({ error: { code: "Offline", message: "x" } }));
    await b.ctl.init();
    expect(b.ctl.view).toBe("form");
  });

  it("follows snapshot updates", async () => {
    const { ctl, push } = setup();
    await ctl.init();
    push(snap({ readOnly: true }));
    expect(ctl.view).toBe("readonly");
  });
});

describe("prefill", () => {
  it("link prefill skips non-http urls", async () => {
    for (const tab of [
      { id: 1, url: "chrome://newtab/" },
      { id: 1, url: "file:///x" },
      null,
    ]) {
      const { ctl } = setup({ activeTab: vi.fn(async () => tab) });
      await ctl.init();
      expect(ctl.form.link).toBe("");
    }
  });

  it("prefills the link and the default status", async () => {
    const { ctl } = setup();
    await ctl.init();
    expect(ctl.form.link).toBe("https://x.test/job");
    expect(ctl.form.status).toBe("Saved");
    expect(ctl.labels).toEqual(["Saved", "Applied"]);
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
      drafts: { read: vi.fn(async () => d), write: vi.fn(), drop: vi.fn() },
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
      drafts: { read: vi.fn(async () => d), write: vi.fn(), drop: vi.fn() },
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
    expect(services.drafts.write).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(services.drafts.write).toHaveBeenCalledTimes(1);
    expect(services.drafts.write).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ company: "Ac", linkEdited: false }),
    );
  });

  it("editing the link marks it edited", async () => {
    const { ctl, services } = setup();
    await ctl.init();
    ctl.setField("link", "");
    ctl.flush();
    expect(services.drafts.write).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ link: "", linkEdited: true }),
    );
  });

  it("flush writes at once and cancels the timer", async () => {
    const { ctl, services } = setup();
    await ctl.init();
    ctl.setField("notes", "n");
    ctl.flush();
    vi.advanceTimersByTime(500);
    expect(services.drafts.write).toHaveBeenCalledTimes(1);
  });

  it("does nothing without a tab", async () => {
    const { ctl, services } = setup({ activeTab: vi.fn(async () => null) });
    await ctl.init();
    ctl.setField("company", "A");
    ctl.flush();
    expect(services.drafts.write).not.toHaveBeenCalled();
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
    expect(services.drafts.drop).toHaveBeenCalledWith(7);
    expect(services.drafts.write).not.toHaveBeenCalled();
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

  it("statusGroup is the label's sheet category; undefined when uncategorised or unknown", async () => {
    const s = snap({ rows });
    const schema = s.schema;
    if (!schema) throw new Error("no schema");
    schema.labels = [
      { label: "Applied", category: "Active" },
      { label: "Saved", category: "" },
    ];
    const { ctl } = setup({}, s);
    await ctl.init();
    expect(ctl.statusGroup("Applied")).toBe("Active");
    expect(ctl.statusGroup("Saved")).toBeUndefined();
    expect(ctl.statusGroup("Nope")).toBeUndefined();
    expect(ctl.statusGroup("")).toBeUndefined();
  });

  it("omits missing label and date", async () => {
    const { ctl } = setup(
      {},
      snap({ rows: [row({ status: [], addedOn: undefined })] }),
    );
    await ctl.init();
    ctl.setField("company", "Acme");
    ctl.setField("title", "Dev");
    expect(ctl.status.text).toBe("Already in tracker");
  });

  it("duplicateRow has an empty label and no tone for a row without status", async () => {
    const { ctl } = setup(
      {},
      snap({ rows: [row({ status: [], addedOn: undefined })] }),
    );
    await ctl.init();
    ctl.setField("company", "Acme");
    ctl.setField("title", "Dev");
    expect(ctl.duplicateRow).toEqual({ label: "", tone: null, added: "" });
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
  async function ready(over: Partial<PopupServices> = {}) {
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
    await vi.waitFor(() => expect(rpcCalled).toBe(true));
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
    expect(services.drafts.drop).toHaveBeenCalledWith(7);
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
    expect(services.drafts.drop).toHaveBeenCalledWith(7);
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
    expect(services.drafts.write).toHaveBeenCalled();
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

describe("navigation", () => {
  it("Set up tracker opens onboarding and closes", async () => {
    const { ctl, services } = setup({}, null);
    await ctl.init();
    await ctl.setUp();
    expect(services.openOptions).toHaveBeenCalledWith(true);
    expect(services.close).toHaveBeenCalled();
  });

  it("Sign in and Settings open the settings page", async () => {
    const { ctl, services } = setup();
    await ctl.init();
    await ctl.signIn();
    await ctl.openSettings();
    expect(services.openOptions).toHaveBeenNthCalledWith(1, false);
    expect(services.openOptions).toHaveBeenNthCalledWith(2, false);
    expect(services.close).toHaveBeenCalledTimes(2);
  });

  it("Open sheet uses the connected sheet id", async () => {
    const { ctl, services } = setup();
    await ctl.init();
    await ctl.openSheet();
    expect(services.openSheet).toHaveBeenCalledWith("sheet1");
    expect(services.close).toHaveBeenCalled();
  });
});

describe("a finished draft never comes back", () => {
  it("pagehide with no edits writes nothing", async () => {
    const { ctl, services } = setup();
    await ctl.init();
    ctl.flush();
    expect(services.drafts.write).not.toHaveBeenCalled();
  });

  it("pagehide during adding writes nothing; the draft is dropped first", async () => {
    let finish: (v: unknown) => void = () => {};
    const order: string[] = [];
    const { ctl, services } = setup({
      rpc: vi.fn(() => {
        order.push("rpc");
        return new Promise((r) => (finish = r));
      }) as never,
      drafts: {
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
    await vi.waitFor(() => expect(order).toEqual(["drop", "rpc"]));
    ctl.flush();
    finish({ status: "done", result: null });
    await p;
    expect(services.drafts.write).not.toHaveBeenCalled();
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
    expect(services.drafts.write).not.toHaveBeenCalled();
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
    expect(services.drafts.write).toHaveBeenCalledWith(
      7,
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
      drafts: { read: vi.fn(async () => d), write: vi.fn(), drop: vi.fn() },
    });
    await ctl.init();
    expect(ctl.form.status).toBe("");
  });
});

describe("confirmation and notes", () => {
  const written = {
    company: "Acme",
    title: "Dev",
    status: "Saved",
    tone: null,
    host: "jobs.test",
  };
  const fill = (ctl: { setField: (f: never, v: string) => void }) => {
    ctl.setField("company" as never, "Acme");
    ctl.setField("title" as never, "Dev");
    ctl.setField("link" as never, "www.jobs.test/a/b");
  };

  it("done shows the added view with the written row and its link host", async () => {
    const { ctl } = setup();
    await ctl.init();
    fill(ctl);
    await ctl.submit();
    expect(ctl.view).toBe("added");
    expect(ctl.added).toEqual(written);
  });

  it("the added row carries the tone of its status's category colour", async () => {
    const coloured = snap();
    const schema = coloured.schema;
    if (!schema) throw new Error("no schema");
    schema.labels = [{ label: "Saved", category: "Wishlist" }];
    schema.categories = [{ name: "Wishlist", color: "#CFE2F3", meaning: "" }];
    const { ctl } = setup({}, coloured);
    await ctl.init();
    fill(ctl);
    await ctl.submit();
    expect(ctl.added?.tone).toEqual(toneFromColour("#CFE2F3"));
  });

  it("queued shows the added view too, even when the snapshot turns signed out", async () => {
    const { ctl, push } = setup({
      rpc: vi.fn(async () => ({
        status: "queued",
        error: { code: "Offline", message: "x" },
      })) as never,
    });
    await ctl.init();
    fill(ctl);
    await ctl.submit();
    push(snap({ error: { code: "AuthExpired", message: "x" } }));
    expect(ctl.view).toBe("added");
    expect(ctl.status.kind).toBe("queued");
  });

  it("failure and duplicate keep the form", async () => {
    const { ctl } = setup({
      rpc: vi.fn(async () => ({
        status: "failed",
        error: { code: "Forbidden", message: "no" },
      })) as never,
    });
    await ctl.init();
    fill(ctl);
    await ctl.submit();
    expect(ctl.view).toBe("form");
    expect(ctl.added).toBeNull();
  });

  it("no link gives an empty host", async () => {
    const { ctl } = setup({
      activeTab: vi.fn(async () => ({ id: 7, url: "chrome://x" })),
    });
    await ctl.init();
    ctl.setField("company", "A");
    await ctl.submit();
    expect(ctl.added?.host).toBe("");
  });

  it("addAnother returns to an empty form with the tab link and no outcome", async () => {
    const { ctl } = setup();
    await ctl.init();
    fill(ctl);
    await ctl.submit();
    ctl.addAnother();
    expect(ctl.view).toBe("form");
    expect(ctl.added).toBeNull();
    expect(ctl.status.kind).toBe("idle");
    expect(ctl.form.company).toBe("");
    expect(ctl.form.link).toBe("https://x.test/job");
  });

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
      drafts: {
        read: vi.fn(async () => draft),
        write: vi.fn(async () => {}),
        drop: vi.fn(async () => {}),
      },
    });
    await b.ctl.init();
    expect(b.ctl.notesOpen).toBe(true);
  });

  it("flush after addAnother writes no draft", async () => {
    const { ctl, services } = setup();
    await ctl.init();
    fill(ctl);
    await ctl.submit();
    ctl.addAnother();
    ctl.flush();
    expect(services.drafts.write).not.toHaveBeenCalled();
  });

  it("host of a link without a scheme, with a port, or not an address", async () => {
    const hosts: string[] = [];
    for (const link of [
      "localhost:3000/x",
      "https://www.jobs.test/a",
      "jobs.test/a",
      "http://[bad",
    ]) {
      const { ctl } = setup({
        activeTab: vi.fn(async () => ({ id: 7, url: "chrome://x" })),
      });
      await ctl.init();
      ctl.setField("company", "A");
      ctl.setField("link", link);
      await ctl.submit();
      hosts.push(ctl.added?.host ?? "?");
    }
    expect(hosts).toEqual(["localhost", "jobs.test", "jobs.test", ""]);
  });
});
