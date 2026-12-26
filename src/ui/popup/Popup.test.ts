// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { PRODUCT_NAME } from "@/config";
import { must } from "@@/test/helpers/must";
import { siteNames } from "@/sites/catalog";
import { toneFromColour } from "@/tracker/tone";
import { DUPLICATE_HINT } from "./controller.svelte";
import Popup from "./Popup.svelte";
import { until } from "@@/test/helpers/until";
import { fakeSiteServices } from "@@/test/helpers/services";
import type { PopupServices } from "./services";

afterEach(() => {
  cleanup();
});

/** Visible text only: the hidden live region repeats every outcome. */
const inMain = () => within(document.querySelector("main") as HTMLElement);
const live = () => screen.getByRole("status");

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My tracker", id: "sheet1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [
        { label: "Saved", category: "" },
        { label: "Applied", category: "" },
      ],
      categories: [],
    },
    rows: [],
    unknownLabels: [],
    details: [],
    readOnly: false,
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    ...over,
  };
}

function mountPopup(
  s: TrackerSnapshot | null = snap(),
  over: Partial<PopupServices> = {},
) {
  const services: PopupServices = {
    rpc: vi.fn(async () => ({ status: "done", result: null })) as never,
    snapshots: { read: vi.fn(async () => s), subscribe: () => () => {} },
    sites: fakeSiteServices(),
    activeTab: async () => ({ id: 1, url: "https://x.test/j" }),
    drafts: {
      read: async () => null,
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    openDetails: vi.fn(async () => {}),
    copy: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  return services;
}

describe("Popup", () => {
  it("setup view", async () => {
    const s = mountPopup(null, {
      rpc: vi.fn(async () => {
        throw new Error("x");
      }) as never,
    });
    expect(await inMain().findByText("No tracker is set up yet.")).toBeTruthy();
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    expect(inMain().queryByText(/Adding to/)).toBeNull();
    await fireEvent.click(
      screen.getByRole("button", { name: "Set up tracker" }),
    );
    expect(s.openOptions).toHaveBeenCalledWith(true);
  });

  it("sign-in view", async () => {
    const s = mountPopup(
      snap({ error: { code: "AuthExpired", message: "x" } }),
    );
    expect(
      await inMain().findByText("Sign in to Google to add jobs."),
    ).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(s.openOptions).toHaveBeenCalledWith(false);
    expect(s.close).toHaveBeenCalled();
  });

  it("read-only view", async () => {
    const s = mountPopup(snap({ readOnly: true }));
    expect(
      await inMain().findByText(
        "This spreadsheet is view-only, so jobs can't be added.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    expect(screen.queryByText(/Adding to/)).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Open sheet" }));
    expect(s.openSheet).toHaveBeenCalledWith("sheet1");
  });

  it("form has a visible label per field and focuses Company", async () => {
    mountPopup();
    const company = await screen.findByLabelText(/^Company/);
    for (const l of ["Title", "Link", "Status", "Salary"])
      expect(screen.getByLabelText(l)).toBeTruthy();
    expect(inMain().getByText("Required")).toBeTruthy();
    expect(document.activeElement).toBe(company);
    expect((screen.getByLabelText("Link") as HTMLInputElement).value).toBe(
      "https://x.test/j",
    );
    expect((screen.getByLabelText("Status") as HTMLSelectElement).value).toBe(
      "Saved",
    );
  });

  it("status line is a role=status element, present when empty", async () => {
    mountPopup();
    await screen.findByLabelText(/^Company/);
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("Add is disabled without a company; Enter submits and reports", async () => {
    const s = mountPopup();
    const company = await screen.findByLabelText(/^Company/);
    const add = screen.getByRole("button", { name: "Add to tracker" });
    expect((add as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.input(company, { target: { value: "Acme" } });
    expect((add as HTMLButtonElement).disabled).toBe(false);
    await fireEvent.keyDown(company, { key: "Enter" });
    expect(s.rpc).toHaveBeenCalledWith("tracker.insertRow", {
      company: "Acme",
      title: "",
      link: "https://x.test/j",
      status: "Saved",
    });
    expect(await inMain().findByText("Added to My tracker.")).toBeTruthy();
  });

  it("failure shows the reason and Try again", async () => {
    const rpc = vi
      .fn()
      .mockResolvedValueOnce({
        status: "failed",
        error: { code: "Offline", message: "x" },
      })
      .mockResolvedValueOnce({ status: "done", result: null });
    mountPopup(snap(), { rpc: rpc as never });
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    await inMain().findByText(/Can't reach Google/);
    expect(screen.getByLabelText(/^Company/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add another" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await inMain().findByText("Added to My tracker.")).toBeTruthy();
  });

  it("a ReadOnly refusal shows its own message", async () => {
    const rpc = vi.fn(async () => ({
      status: "failed",
      error: { code: "ReadOnly", message: "This spreadsheet is view-only." },
    }));
    mountPopup(snap(), { rpc: rpc as never });
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    expect(
      await inMain().findByText("This spreadsheet is view-only."),
    ).toBeTruthy();
  });

  it("no Try again once the view turns read-only", async () => {
    let push: (s: TrackerSnapshot) => void = () => {};
    const rpc = vi.fn(async () => {
      push(snap({ readOnly: true }));
      return {
        status: "failed",
        error: { code: "ReadOnly", message: "This spreadsheet is view-only." },
      };
    });
    mountPopup(snap(), {
      rpc: rpc as never,
      snapshots: {
        read: async () => snap(),
        subscribe: (cb) => {
          push = cb;
          return () => {};
        },
      },
    });
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    await inMain().findByText(/view-only, so jobs can't be added/);
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("Clear is disabled while an add is running", async () => {
    let finish: (v: unknown) => void = () => {};
    const rpc = vi.fn(() => new Promise((r) => (finish = r)));
    mountPopup(snap(), { rpc: rpc as never });
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    const clear = (await screen.findByRole("button", {
      name: "Clear",
    })) as HTMLButtonElement;
    expect(clear.disabled).toBe(true);
    finish({ status: "done", result: null });
  });

  it("flushes the draft on pagehide", async () => {
    const s = mountPopup();
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    window.dispatchEvent(new Event("pagehide"));
    expect(s.drafts.write).toHaveBeenCalledWith(
      1,
      expect.objectContaining({ company: "Acme" }),
    );
  });
});

describe("Popup keyboard", () => {
  it("Enter during IME composition does not submit", async () => {
    const s = mountPopup();
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    await fireEvent.keyDown(company, { key: "Enter", isComposing: true });
    expect(s.rpc).not.toHaveBeenCalled();
  });

  it("marks Company as required", async () => {
    mountPopup();
    const company = await screen.findByLabelText(/^Company/);
    expect(company.getAttribute("aria-required")).toBe("true");
    expect((company as HTMLInputElement).required).toBe(true);
  });
});

const row = (over: Record<string, unknown> = {}) => ({
  ref: { key: "k" } as never,
  company: "Acme",
  title: "",
  status: ["Applied"],
  addedOn: "2026-10-30",
  extra: {},
  ...over,
});
const tracked = (over: Partial<TrackerSnapshot> = {}) =>
  snap({
    rows: [row()],
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [
        { label: "Saved", category: "Saved" },
        { label: "Applied", category: "Applied" },
        { label: "Tech interview", category: "In progress" },
        { label: "Offer", category: "Offer" },
        { label: "Rejected", category: "Closed" },
      ],
      // Sheet colours: only In progress and Closed have one.
      categories: [
        { name: "Saved", color: null, meaning: "" },
        { name: "Applied", color: null, meaning: "" },
        { name: "In progress", color: "#B7791F", meaning: "" },
        { name: "Offer", color: null, meaning: "" },
        { name: "Closed", color: "#718096", meaning: "" },
      ],
    },
    ...over,
  });

describe("Popup header", () => {
  it("shows the product name and the tracker line", async () => {
    mountPopup();
    await screen.findByLabelText(/^Company/);
    expect(
      inMain().getByRole("heading", { level: 1, name: PRODUCT_NAME }),
    ).toBeTruthy();
    expect(inMain().getByText("My tracker").parentElement?.textContent).toBe(
      "Adding to My tracker",
    );
    expect(inMain().getByText("My tracker").tagName).toBe("STRONG");
  });

  it("header has Open board (tooltip, opens board and closes popup) and no theme toggle or settings", async () => {
    const s = mountPopup();
    await screen.findByLabelText(/^Company/);
    expect(screen.getByRole("button", { name: "Open board" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Settings" })).toBeNull();
    expect(screen.queryByRole("button", { name: /theme/i })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Open board" }).getAttribute("title"),
    ).toBe("Open board");
    await fireEvent.click(screen.getByRole("button", { name: "Open board" }));
    expect(s.openBoard).toHaveBeenCalled();
    expect(s.close).toHaveBeenCalled();
  });
});

describe("Popup form layout", () => {
  it("Clear sits left of Add to tracker in the footer", async () => {
    mountPopup();
    await screen.findByLabelText(/^Company/);
    const buttons = [
      ...document.querySelectorAll<HTMLButtonElement>("footer button"),
    ].map((b) => b.textContent?.trim());
    expect(buttons).toEqual(["Clear", "Add to tracker"]);
  });

  it("the status dot follows the sheet colour of the label's category; neutral without one; none for the empty choice", async () => {
    mountPopup(tracked({ rows: [] }));
    const select = (await screen.findByLabelText(
      "Status",
    )) as HTMLSelectElement;
    // The chosen option's dot is the one the closed field shows.
    const dot = () =>
      select.querySelector<HTMLElement>(
        `option[value="${CSS.escape(select.value)}"] [data-testid="status-dot"]`,
      );
    const field = () => select.closest<HTMLElement>(".sel");
    // The default status has no sheet colour: a dot, but no custom properties.
    expect(dot()?.getAttribute("style")).toBeNull();
    for (const [label, colour] of [
      ["Tech interview", "#B7791F"],
      ["Rejected", "#718096"],
    ] as const) {
      await fireEvent.change(select, { target: { value: label } });
      const tone = must(toneFromColour(colour));
      for (const mode of ["light", "dark"] as const)
        for (const k of ["bg", "ink", "dot"] as const)
          for (const el of [dot(), field()])
            expect(el?.style.getPropertyValue(`--tone-${k}-${mode}`)).toBe(
              tone[mode][k],
            );
    }
    // "Offer" has no colour in the sheet: neutral, not green.
    for (const label of ["Offer", "Applied"]) {
      await fireEvent.change(select, { target: { value: label } });
      expect(dot()?.getAttribute("style")).toBeNull();
    }
    await fireEvent.change(select, { target: { value: "" } });
    expect(dot()).toBeNull();
  });

  it("the band holds Company, Title and Link in order, each with a visually hidden label", async () => {
    mountPopup();
    await screen.findByLabelText(/^Company/);
    const band = document.querySelector(".band") as HTMLElement;
    const inputs = [...band.querySelectorAll("input")];
    expect(inputs.map((i) => i.id)).toEqual([
      "pf-company",
      "pf-title",
      "pf-link",
    ]);
    for (const [text, id] of [
      ["Company", "pf-company"],
      ["Title", "pf-title"],
      ["Link", "pf-link"],
    ]) {
      const label = band.querySelector<HTMLElement>(`label[for="${id}"]`);
      expect(label?.textContent).toBe(text);
      expect(label?.classList.contains("sr-only")).toBe(true);
    }
    expect(screen.getByLabelText("Title")).toBe(inputs[1]);
    expect(band.nextElementSibling?.classList.contains("body")).toBe(true);
  });

  it("the Company input is the headline size", () => {
    const form = readFileSync("src/ui/job-form/JobForm.svelte", "utf8");
    const rule = /input\.company\s*{([^}]*)}/.exec(form)?.[1] ?? "";
    expect(rule).toMatch(/font-size:\s*var\(--sh-text-headline\)/);
    expect(rule).toMatch(/font-weight:\s*var\(--sh-weight-bold\)/);
    const tokens = readFileSync("src/ui/styles/tokens.css", "utf8");
    expect(tokens).toMatch(/--sh-text-headline:\s*22px/);
  });

  it("Status offers an empty 'No status' choice and lists labels under their category", async () => {
    const s = snap();
    const schema = must(s.schema);
    schema.labels = [
      { label: "Saved", category: "" },
      { label: "Applied", category: "Active" },
    ];
    mountPopup(s);
    const select = (await screen.findByLabelText(
      "Status",
    )) as HTMLSelectElement;
    expect(select.options[0]?.textContent?.trim()).toBe("No status");
    expect(select.options[0]?.value).toBe("");
    // Grouping and tint are StatusSelect props; the form must pass them.
    const form = readFileSync("src/ui/job-form/JobForm.svelte", "utf8");
    expect(form).toMatch(/group:\s*ctl\.statusGroup\(l\)/);
    expect(form).toMatch(/<StatusSelect[^>]*\btinted\b/);
  });

  it("Notes start collapsed and open on click with focus", async () => {
    mountPopup();
    await screen.findByLabelText(/^Company/);
    expect(screen.queryByLabelText("Notes")).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Add a note" }));
    const notes = await screen.findByLabelText("Notes");
    expect(document.activeElement).toBe(notes);
    expect(screen.queryByRole("button", { name: "Add a note" })).toBeNull();
  });

  it("a restored draft with notes opens them", async () => {
    mountPopup(snap(), {
      drafts: {
        read: async () => ({
          company: "Acme",
          title: "",
          link: "",
          linkEdited: false,
          status: "",
          salary: "",
          notes: "call back",
          updatedAt: 1,
        }),
        write: async () => {},
        drop: async () => {},
      },
    });
    const notes = (await screen.findByLabelText(
      "Notes",
    )) as HTMLTextAreaElement;
    expect(notes.value).toBe("call back");
  });

  it("a duplicate shows a notice at the top of the body, above the Status row, with the row's status; one live region announces message and hint", async () => {
    const s = mountPopup(tracked());
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    const notice = document.querySelector(".sh-notice") as HTMLElement;
    expect(within(notice).getByText("Already in your tracker")).toBeTruthy();
    expect(notice.querySelector(".sh-pill")?.textContent).toBe("Applied");
    // "Applied" has no sheet colour: the neutral pill.
    expect(notice.querySelector(".sh-pill")?.getAttribute("style")).toBeNull();
    expect(within(notice).getByText("added 30 Oct")).toBeTruthy();
    expect(notice.querySelector(".dup-hint")?.textContent).toBe(DUPLICATE_HINT);
    // The form below stays fully readable: no dimming.
    expect(document.querySelector(".body")?.classList.contains("dim")).toBe(
      false,
    );
    expect(notice.closest("[role=status]")).toBeNull();
    expect(document.querySelectorAll("[role=status]")).toHaveLength(1);
    expect(live().textContent).toBe(
      "Already in tracker: Applied · added 30 Oct Change the company or title to add a different role. To update this one, edit its row in the sheet.",
    );
    const pair = document.querySelector(".pair") as HTMLElement;
    expect(
      notice.compareDocumentPosition(pair) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(document.querySelector(".body")?.firstElementChild).toBe(notice);
    await fireEvent.click(
      within(notice).getByRole("button", { name: "Open sheet" }),
    );
    expect(s.openSheet).toHaveBeenCalledWith("sheet1");
    expect(
      (
        screen.getByRole("button", {
          name: "Add to tracker",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

describe("Popup confirmation", () => {
  const add = async (
    s: TrackerSnapshot,
    rpcResult: unknown,
    link = "https://apply.test/j/1",
  ) => {
    const services = mountPopup(s, {
      rpc: vi.fn(async () => rpcResult) as never,
      activeTab: async () => ({ id: 1, url: link }),
    });
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Ajaib" } });
    await fireEvent.input(screen.getByLabelText("Title"), {
      target: { value: "Backend" },
    });
    await fireEvent.change(screen.getByLabelText("Status"), {
      target: { value: "Tech interview" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    return services;
  };

  it("an add shows the written row, the site line and Open sheet", async () => {
    const s = await add(tracked({ rows: [] }), {
      status: "done",
      result: null,
    });
    expect(await inMain().findByText("Added to My tracker.")).toBeTruthy();
    expect(inMain().getByText("Ajaib")).toBeTruthy();
    expect(inMain().getByText("Backend")).toBeTruthy();
    expect(inMain().getByText("Tech interview")).toBeTruthy();
    expect(inMain().getByText("on apply.test")).toBeTruthy();
    expect(
      inMain().getByText(
        `Cards for this company on ${siteNames()} now show its status.`,
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Open sheet" }));
    expect(s.openSheet).toHaveBeenCalledWith("sheet1");
  });

  it("a queued add shows the confirmation without the site line", async () => {
    await add(tracked({ rows: [] }), {
      status: "queued",
      error: { code: "Offline", message: "x" },
    });
    expect(
      await inMain().findByText(
        "Saved here. It will be added when the tracker is reachable.",
      ),
    ).toBeTruthy();
    expect(inMain().getByText("Ajaib")).toBeTruthy();
    expect(inMain().queryByText(/Cards for this company/)).toBeNull();
  });

  it("Add another returns to an empty form with the tab's Link", async () => {
    await add(tracked({ rows: [] }), { status: "done", result: null });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Add another" }),
    );
    const company = (await screen.findByLabelText(
      /^Company/,
    )) as HTMLInputElement;
    expect(company.value).toBe("");
    expect((screen.getByLabelText("Link") as HTMLInputElement).value).toBe(
      "https://apply.test/j/1",
    );
    expect(screen.getByRole("status").textContent).toBe("");
    expect(document.activeElement).toBe(company);
  });
});

describe("Popup accessibility and edge cases", () => {
  const addAcme = async (services: Partial<PopupServices>, s = snap()) => {
    const m = mountPopup(s, services);
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    return m;
  };

  it("after an add, focus is in the confirmation and the one live region holds the outcome", async () => {
    const region = (mountPopup(), live());
    await screen.findByLabelText(/^Company/);
    await fireEvent.input(screen.getByLabelText(/^Company/), {
      target: { value: "Acme" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    const heading = await screen.findByRole("heading", {
      name: "Added to My tracker.",
    });
    expect(document.activeElement).toBe(heading);
    expect(heading.getAttribute("tabindex")).toBe("-1");
    expect(document.querySelectorAll("[role=status]")).toHaveLength(1);
    expect(live()).toBe(region);
    expect(region.textContent).toBe("Added to My tracker.");
  });

  it("Try again follows the last form field and precedes the footer buttons", async () => {
    await addAcme({
      rpc: vi.fn(async () => ({
        status: "failed",
        error: { code: "Offline", message: "x" },
      })) as never,
    });
    await screen.findByRole("button", { name: "Try again" });
    await fireEvent.click(screen.getByRole("button", { name: "Add a note" }));
    const order = [
      ...document.querySelectorAll("input, select, textarea, button"),
    ];
    const at = (el: Element) => order.indexOf(el);
    const again = screen.getByRole("button", { name: "Try again" });
    expect(at(again)).toBeGreaterThan(at(screen.getByLabelText("Notes")));
    expect(at(again)).toBeLessThan(
      at(screen.getByRole("button", { name: "Clear" })),
    );
    // Outside the scrolling body, so it stays in view.
    expect(again.closest(".body")).toBeNull();
  });

  it("the confirmation stays when the snapshot turns read-only; Add another then shows the read-only view", async () => {
    let push: (s: TrackerSnapshot) => void = () => {};
    await addAcme({
      snapshots: {
        read: async () => snap(),
        subscribe: (cb) => {
          push = cb;
          return () => {};
        },
      },
    });
    await screen.findByRole("heading", { name: "Added to My tracker." });
    push(snap({ readOnly: true }));
    await fireEvent.click(
      await screen.findByRole("button", { name: "Add another" }),
    );
    expect(
      await inMain().findByText(
        "This spreadsheet is view-only, so jobs can't be added.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
  });
});

describe("popup control height", () => {
  const popupCss = readFileSync("src/ui/popup/popup.css", "utf8");
  const form = readFileSync("src/ui/job-form/JobForm.svelte", "utf8");

  it("sets one control height for the whole popup", () => {
    const app = /#app\s*{([^}]*)}/.exec(popupCss)?.[1] ?? "";
    expect(app).toMatch(/--sh-control:\s*var\(--sh-control-lg\)/);
  });

  // The band's lines are the one exception: unboxed inputs sized by their type, not by a control height.
  it("no field or button of the form sets a height of its own", () => {
    const heights = [...form.matchAll(/min-height:\s*([^;]+);/g)].map(
      (m) => m[1],
    );
    expect(heights.every((h) => h === "0" || h === "var(--sh-control)")).toBe(
      true,
    );
    expect(popupCss).not.toMatch(/\.pp-footer button\s*{[^}]*min-height/);
  });
});

describe("popup footer", () => {
  const css = readFileSync("src/ui/popup/popup.css", "utf8");
  const rule = /\.pp-footer button\s*{([^}]*)}/.exec(css)?.[1] ?? "";

  it("gives both buttons the same type size and side padding", () => {
    expect(rule).toMatch(/padding:\s*0 var\(--sh-space-5\)/);
    expect(rule).toMatch(/font-size:\s*var\(--sh-text-md\)/);
    expect(css).not.toMatch(/\.pp-footer \.(quiet|primary)\s*{/);
    expect(css).not.toMatch(/margin-left:\s*calc\(.*-1\)/);
  });

  it.each(["../job-form/JobForm.svelte", "AddedView.svelte"])(
    "%s: the secondary action is an outlined button, not a quiet text button",
    (file) => {
      const src = readFileSync(`src/ui/popup/${file}`, "utf8");
      const footer =
        /<footer class="pp-footer">([\s\S]*?)<\/footer>/.exec(src)?.[1] ?? "";
      expect(footer).toContain("<button");
      expect(footer).not.toMatch(/class="quiet"/);
    },
  );
});

describe("Popup site nudge", () => {
  const onSnap = () => {
    const s = snap();
    return {
      ...s,
      schema: { ...must(s.schema), settings: { linkedinPages: "On" } },
    };
  };

  it("shows above the form; Allow grants, Not here dismisses", async () => {
    const sites = fakeSiteServices({ grant: vi.fn(async () => true) });
    mountPopup(onSnap(), { sites });
    expect(
      await screen.findByText(/LinkedIn is on in your tracker/),
    ).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(sites.grant).toHaveBeenCalledWith("linkedin");
    await until(() =>
      expect(screen.queryByText(/LinkedIn is on in your tracker/)).toBeNull(),
    );
  });

  it("Not here records the dismissal and hides the line", async () => {
    const sites = fakeSiteServices();
    mountPopup(onSnap(), { sites });
    await fireEvent.click(
      await screen.findByRole("button", { name: "Not here" }),
    );
    expect(sites.dismiss).toHaveBeenCalledWith("linkedin");
    await until(() =>
      expect(screen.queryByText(/LinkedIn is on in your tracker/)).toBeNull(),
    );
  });

  it("is hidden when the site is already allowed, off, or the view is not the form", async () => {
    mountPopup(onSnap(), {
      sites: fakeSiteServices({ granted: vi.fn(async () => true) }),
    });
    await screen.findByRole("button", { name: "Clear" });
    expect(screen.queryByText(/LinkedIn is on in your tracker/)).toBeNull();
    cleanup();
    mountPopup(snap());
    await screen.findByRole("button", { name: "Clear" });
    expect(screen.queryByText(/LinkedIn is on in your tracker/)).toBeNull();
    cleanup();
    mountPopup({ ...onSnap(), readOnly: true });
    await until(() => expect(screen.getByText(/view-only/)).toBeTruthy());
    expect(screen.queryByText(/LinkedIn is on in your tracker/)).toBeNull();
  });
});

describe("Popup: My details", () => {
  const saved = snap({ details: [{ name: "Phone", value: "0048" }] });
  const button = (name: string) => screen.getByRole("button", { name });

  it("copies on a click and announces it in the one live region", async () => {
    const s = mountPopup(saved);
    await screen.findByRole("button", { name: "Copy Phone" });
    const company = await screen.findByLabelText(/^Company/);
    await until(() => expect(document.activeElement).toBe(company));
    await fireEvent.click(button("Copy Phone"));
    expect(s.copy).toHaveBeenCalledWith("0048");
    await until(() => expect(live().textContent).toBe("Phone copied"));
    expect(s.close).not.toHaveBeenCalled();
    expect(s.drafts.write).not.toHaveBeenCalled();
    // Two seconds later the outcome goes and Edit is back.
    await screen.findByRole("button", { name: "Edit" }, { timeout: 3000 });
    expect(live().textContent).toBe("");
  });

  it("opens the settings section from Edit and closes", async () => {
    const s = mountPopup(saved);
    await screen.findByRole("button", { name: "Edit" });
    await fireEvent.click(button("Edit"));
    await until(() => expect(s.close).toHaveBeenCalled());
    expect(s.openDetails).toHaveBeenCalled();
  });

  it.each([
    ["signed out", { error: { code: "AuthExpired", message: "x" } as const }],
    ["view-only", { readOnly: true }],
  ])("keeps the buttons without Edit when %s", async (_what, over) => {
    mountPopup({ ...saved, ...over });
    await screen.findByRole("button", { name: "Copy Phone" });
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("has no band without a tracker", async () => {
    mountPopup({ ...saved, backend: null });
    await inMain().findByText("No tracker is set up yet.");
    expect(screen.queryByRole("heading", { name: "My details" })).toBeNull();
  });

  it("invites to add from a stored copy without details, asking the worker nothing", async () => {
    const s = mountPopup(snap({ details: undefined }));
    await screen.findByRole("button", { name: "Add" });
    expect(s.rpc).not.toHaveBeenCalled();
  });
});
