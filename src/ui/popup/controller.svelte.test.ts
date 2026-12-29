// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { toneFromColour } from "@/tracker/tone";
import { createPopup } from "./controller.svelte";
import { fakeSiteServices } from "@@/test/helpers/services";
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
    activeTab: vi.fn(async () => ({ id: 7, url: "https://x.test/job" })),
    drafts: {
      read: vi.fn(async () => null),
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    copy: vi.fn(async () => {}),
    openDetails: vi.fn(async () => {}),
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

describe("details band", () => {
  const details = [
    { name: "Phone", value: "+48 1" },
    { name: "Email", value: "" },
    { name: "GitHub", value: "g" },
  ];
  const signin = { error: { code: "AuthExpired" as const, message: "x" } };

  async function ready(s: TrackerSnapshot | null) {
    const x = setup({}, s);
    await x.ctl.init();
    return x;
  }

  it("is none while loading", () => {
    expect(setup().ctl.band).toBe("none");
  });

  it("lists the details with a value, in order", async () => {
    const { ctl } = await ready(snap({ details }));
    expect(ctl.details).toEqual([details[0], details[2]]);
  });

  it("applies the waiting changes", async () => {
    const { ctl } = await ready(
      snap({
        details,
        pendingDetails: [
          { id: "1", op: { type: "setDetail", name: "Email", value: "e" } },
        ],
      }),
    );
    expect(ctl.details.map((d) => d.name)).toEqual([
      "Phone",
      "Email",
      "GitHub",
    ]);
  });

  it.each([
    ["form with values", snap({ details }), "edit"],
    ["form without", snap({ details: null }), "add"],
    ["form, never read", snap(), "add"],
    ["signin with values", snap({ details, ...signin }), "copy"],
    ["signin without", snap(signin), "none"],
    ["read-only with values", snap({ details, readOnly: true }), "copy"],
    ["read-only without", snap({ details: [], readOnly: true }), "none"],
    ["setup", snap({ details, backend: null }), "none"],
  ])("%s", async (_, s, band) => {
    expect((await ready(s)).ctl.band).toBe(band);
  });

  it("added follows the form, also after a push", async () => {
    const { ctl, push } = await ready(snap({ details }));
    ctl.setField("company", "Acme");
    await ctl.submit();
    expect(ctl.view).toBe("added");
    expect(ctl.band).toBe("edit");
    push(snap({ details: [] }));
    expect(ctl.band).toBe("add");
  });

  it("openDetails opens the section, then closes", async () => {
    const { ctl, services } = await ready(snap({ details }));
    const done = ctl.openDetails();
    expect(services.close).not.toHaveBeenCalled();
    await done;
    expect(services.openDetails).toHaveBeenCalledOnce();
    expect(services.close).toHaveBeenCalledOnce();
  });

  it("copies through the service and ends the outcome on destroy", async () => {
    const { ctl, services } = await ready(snap({ details }));
    await ctl.detailCopy.copy({ name: "GitHub", value: "g" });
    expect(services.copy).toHaveBeenCalledWith("g");
    expect(ctl.detailCopy.outcome?.text).toBe("GitHub copied");
    ctl.destroy();
    expect(vi.getTimerCount()).toBe(0);
  });
});
