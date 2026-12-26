// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { toneFromColour } from "@/tracker/tone";
import { createPopup } from "./controller.svelte";
import { popupServices, popupSnap } from "@@/test/helpers/popup";
import { until } from "@@/test/helpers/until";
import type { PopupServices } from "./services";

const snap = popupSnap;

function setup(
  over: Partial<PopupServices> = {},
  s: TrackerSnapshot | null = snap(),
) {
  let push: (s: TrackerSnapshot) => void = () => {};
  const services = popupServices(s, {
    snapshots: {
      read: vi.fn(async () => s),
      subscribe: vi.fn((cb) => {
        push = cb;
        return () => {};
      }),
    },
    ...over,
  });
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

const DETAILS = [
  { name: "Phone", value: " =1+1" },
  { name: "Email", value: "" },
  { name: "Website", value: "   " },
  { name: "LinkedIn", value: "https://linkedin.com/in/alex-morgan-example" },
];
const FILLED = [DETAILS[0], DETAILS[3]];

describe("details band", () => {
  const withDetails = (over: Partial<TrackerSnapshot> = {}) =>
    snap({ details: DETAILS, ...over });
  const signedOut = { error: { code: "AuthExpired", message: "x" } } as const;

  it("is none while loading", () => {
    const { ctl } = setup({}, withDetails());
    expect(ctl.band).toBeNull();
  });

  it("is none without a tracker", async () => {
    const { ctl } = setup({}, withDetails({ backend: null }));
    await ctl.init();
    expect(ctl.view).toBe("setup");
    expect(ctl.band).toBeNull();
  });

  it("form: the details with a value, in sheet order, and editable", async () => {
    const { ctl } = setup({}, withDetails());
    await ctl.init();
    expect(ctl.band).toEqual({ details: FILLED, editable: true });
  });

  it("added: the same as the form", async () => {
    const { ctl } = setup({}, withDetails());
    await ctl.init();
    ctl.setField("company", "Acme");
    await ctl.submit();
    expect(ctl.view).toBe("added");
    expect(ctl.band).toEqual({ details: FILLED, editable: true });
  });

  it("form with no value filled in stays to offer Add", async () => {
    for (const details of [[], [{ name: "Email", value: "" }]]) {
      const { ctl } = setup({}, snap({ details }));
      await ctl.init();
      expect(ctl.band).toEqual({ details: [], editable: true });
    }
  });

  it("signed out: the details of the last good copy, not editable", async () => {
    const { ctl } = setup({}, withDetails({ stale: true, ...signedOut }));
    await ctl.init();
    expect(ctl.view).toBe("signin");
    expect(ctl.band).toEqual({ details: FILLED, editable: false });
  });

  it("read-only: the details, not editable", async () => {
    const { ctl } = setup({}, withDetails({ readOnly: true }));
    await ctl.init();
    expect(ctl.band).toEqual({ details: FILLED, editable: false });
  });

  it("signed out or read-only without a filled detail is none", async () => {
    for (const over of [signedOut, { readOnly: true }]) {
      const { ctl } = setup({}, snap(over));
      await ctl.init();
      expect(ctl.band).toBeNull();
    }
  });

  it("a copy without details asks for one load, and offers nothing until it is there", async () => {
    let answer!: (s: TrackerSnapshot) => void;
    const rpc = vi.fn(() => new Promise((r) => (answer = r)));
    const { ctl } = setup({ rpc: rpc as never }, snap({ details: undefined }));
    await ctl.init();
    expect(ctl.view).toBe("form");
    expect(ctl.band).toBeNull();
    expect(rpc.mock.calls).toEqual([["tracker.refresh", undefined]]);
    answer(withDetails());
    await until(() =>
      expect(ctl.band).toEqual({ details: FILLED, editable: true }),
    );
  });

  it("a failed load for the details leaves the form as it is", async () => {
    const failed = snap({ details: undefined, ...signedOut });
    let push: (s: TrackerSnapshot) => void = () => {};
    const rpc = vi.fn(async () => {
      push(failed);
      return failed;
    });
    const t = setup({ rpc: rpc as never }, snap({ details: undefined }));
    push = t.push;
    await t.ctl.init();
    await until(() => expect(rpc).toHaveBeenCalledTimes(1));
    await vi.advanceTimersByTimeAsync(0);
    expect(t.ctl.view).toBe("form");
    expect(t.ctl.band).toBeNull();
    t.push(failed); // a later one is news
    expect(t.ctl.view).toBe("signin");
  });

  it("a copy with details, or of no tracker, asks for no load", async () => {
    for (const s of [withDetails(), snap({ backend: null })]) {
      const { ctl, services } = setup({}, s);
      await ctl.init();
      expect(services.rpc).not.toHaveBeenCalled();
    }
  });

  it("follows a pushed snapshot", async () => {
    const { ctl, push } = setup();
    await ctl.init();
    push(withDetails());
    expect(ctl.band?.details).toEqual(FILLED);
  });

  it("copies the value untouched and leaves form, draft and popup alone", async () => {
    const { ctl, services } = setup({}, withDetails());
    await ctl.init();
    ctl.setField("company", "Ac");
    vi.advanceTimersByTime(200);
    vi.mocked(services.drafts.write).mockClear();
    await ctl.copyDetail({ name: "Phone", value: " =1+1" });
    expect(services.copy).toHaveBeenCalledWith(" =1+1");
    expect(ctl.copied).toEqual({ name: "Phone", ok: true });
    vi.advanceTimersByTime(2000);
    expect(ctl.copied).toBeNull();
    expect(ctl.form.company).toBe("Ac");
    expect(services.drafts.write).not.toHaveBeenCalled();
    expect(services.drafts.drop).not.toHaveBeenCalled();
    expect(services.close).not.toHaveBeenCalled();
  });

  it("editDetails opens the section, then closes the popup", async () => {
    const { ctl, services } = setup({}, withDetails());
    await ctl.init();
    await ctl.editDetails();
    expect(services.openDetails).toHaveBeenCalled();
    expect(services.close).toHaveBeenCalled();
  });
});
