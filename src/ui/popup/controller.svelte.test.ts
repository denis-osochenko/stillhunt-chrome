// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { toneFromColour } from "@/tracker/tone";
import { createPopup } from "./controller.svelte";
import { fakeFileServices, fakeSiteServices } from "@@/test/helpers/services";
import type { PopupServices } from "./services";

const LABELS = [
  { label: "Saved", category: "" },
  { label: "Applied", category: "" },
];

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
    sites: fakeSiteServices(),
    files: fakeFileServices(),
    activeTab: vi.fn(async () => ({ id: 7, url: "https://x.test/job" })),
    drafts: {
      read: vi.fn(async () => null),
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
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
});

describe("drafts", () => {
  it("are kept per tab id", async () => {
    const { ctl, services } = setup();
    await ctl.init();
    ctl.setField("company", "Ac");
    vi.advanceTimersByTime(200);
    expect(services.drafts.write).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ company: "Ac", linkEdited: false }),
    );
    ctl.clear();
    expect(services.drafts.drop).toHaveBeenCalledWith(7);
  });

  it("does nothing without a tab", async () => {
    const { ctl, services } = setup({ activeTab: vi.fn(async () => null) });
    await ctl.init();
    ctl.setField("company", "A");
    ctl.flush();
    expect(services.drafts.write).not.toHaveBeenCalled();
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

describe("file trackers", () => {
  // The background reload answers tracker.load with the same snapshot.
  const fileSetup = (
    over: Partial<PopupServices> = {},
    s: TrackerSnapshot | null = snap(),
  ) =>
    setup(
      {
        rpc: vi.fn(async (m: string) =>
          m === "tracker.load" || m === "tracker.refresh"
            ? s
            : { status: "done", result: null },
        ) as never,
        ...over,
      },
      s,
    );
  const FILE = {
    backend: "excel-file" as const,
    source: { name: "Jobs.xlsx", id: "f1" },
  };
  const REFUSED =
    "Allow access to “Jobs.xlsx” to add jobs. What you typed is kept.";

  it("withdrawn access is the form, not read-only, and the add asks for access", async () => {
    const { ctl } = fileSetup(
      {},
      snap({
        ...FILE,
        readOnly: true,
        error: { code: "FileAccess", message: "x" },
      }),
    );
    await ctl.init();
    expect(ctl.view).toBe("form");
  });

  it("a file that was never opened here is setup, with its name", async () => {
    const { ctl } = fileSetup(
      {},
      snap({ ...FILE, error: { code: "FileNotHere", message: "x" } }),
    );
    await ctl.init();
    expect(ctl.view).toBe("setup");
    expect(ctl.notHereName).toBe("Jobs.xlsx");
  });

  it("a file problem is fileProblem with the notice, and no form", async () => {
    const { ctl } = fileSetup(
      {},
      snap({
        ...FILE,
        readOnly: true,
        loadedAt: new Date(2026, 11, 25, 14, 2).getTime(),
        error: {
          code: "FileMissing",
          message: "it was moved, renamed or deleted",
        },
      }),
    );
    await ctl.init();
    expect(ctl.view).toBe("fileProblem");
    expect(ctl.problemNotice).toBe(
      "Can't use “Jobs.xlsx”: it was moved, renamed or deleted. Showing the copy from 14:02.",
    );
    expect(ctl.canSubmit).toBe(false);
  });

  it("a read-only file without a problem code is fileProblem too", async () => {
    const { ctl } = fileSetup({}, snap({ ...FILE, readOnly: true }));
    await ctl.init();
    expect(ctl.view).toBe("fileProblem");
  });

  it("Set up again opens the page in set-up mode", async () => {
    const { ctl, services } = fileSetup(
      {},
      snap({ ...FILE, error: { code: "FileMissing", message: "x" } }),
    );
    await ctl.init();
    await ctl.setUp();
    expect(services.openOptions).toHaveBeenCalledWith(true);
  });

  it("the add asks for access before the RPC; a refusal keeps the form", async () => {
    const files = fakeFileServices({ request: vi.fn(async () => false) });
    const { ctl, services } = fileSetup({ files }, snap({ ...FILE }));
    await ctl.init();
    ctl.jobForm.setField("company", "Acme");
    await ctl.submit();
    expect(files.request).toHaveBeenCalledWith("f1");
    expect(services.rpc).not.toHaveBeenCalledWith(
      "tracker.insertRow",
      expect.anything(),
    );
    expect(ctl.jobForm.status).toEqual({ kind: "failed", text: REFUSED });
    expect(ctl.jobForm.form.company).toBe("Acme");
    expect(ctl.added).toBeNull();
  });

  it("a granted add goes on to the RPC", async () => {
    const files = fakeFileServices({ request: vi.fn(async () => true) });
    const { ctl, services } = fileSetup({ files }, snap({ ...FILE }));
    await ctl.init();
    ctl.jobForm.setField("company", "Acme");
    await ctl.submit();
    expect(services.rpc).toHaveBeenCalledWith("tracker.insertRow", {
      company: "Acme",
      title: "",
      link: "https://x.test/job",
      status: "Saved",
    });
    expect(ctl.added?.company).toBe("Acme");
  });

  it("Google Sheets adds never ask for file access", async () => {
    const { ctl, services } = fileSetup({});
    await ctl.init();
    ctl.jobForm.setField("company", "Acme");
    await ctl.submit();
    expect(services.files.request).not.toHaveBeenCalled();
    expect(ctl.jobForm.word).toBe("sheet");
  });

  it("the form reads a stored file copy at once and reloads it in the background", async () => {
    const rpc = vi.fn(() => new Promise(() => {}));
    const { ctl } = fileSetup({ rpc: rpc as never }, snap({ ...FILE }));
    await ctl.init();
    expect(ctl.view).toBe("form");
    expect(rpc).toHaveBeenCalledWith("tracker.load", undefined);
    expect(ctl.jobForm.word).toBe("file");
  });

  it("Open board asks for access, opens the board even when refused, and refreshes after a grant", async () => {
    const refused = fakeFileServices({ request: vi.fn(async () => false) });
    const a = fileSetup({ files: refused }, snap({ ...FILE }));
    await a.ctl.init();
    await a.ctl.openBoard();
    expect(refused.request).toHaveBeenCalledWith("f1");
    expect(a.services.openBoard).toHaveBeenCalled();
    expect(a.services.rpc).not.toHaveBeenCalledWith(
      "tracker.refresh",
      undefined,
    );

    const granted = fakeFileServices({ request: vi.fn(async () => true) });
    const b = fileSetup({ files: granted }, snap({ ...FILE }));
    await b.ctl.init();
    await b.ctl.openBoard();
    expect(b.services.rpc).toHaveBeenCalledWith("tracker.refresh", undefined);
    expect(b.services.openBoard).toHaveBeenCalled();
  });
});
