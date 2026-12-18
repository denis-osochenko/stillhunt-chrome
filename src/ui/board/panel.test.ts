// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { must } from "../../../test/helpers/must";
import { spyAnimate } from "../../../test/helpers/motion";
import { renderSection } from "../../../test/helpers/services";
import type { TrackerSnapshot } from "../../service/snapshot";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { rowKey } from "../../tracker/keys";
import { SEED_LABELS } from "../../tracker/labels";
import { SEED_SETTINGS } from "../../tracker/settings";
import type { TrackerRow } from "../../tracker/types";
import Board from "./Board.svelte";
import { createPanelSize } from "./panel-size.svelte";

const NOW = new Date(2026, 11, 18, 14, 5).getTime();

/** A window.matchMedia stand-in driven by one width. */
function stubWidth(initial: number, reduced = true) {
  let width = initial;
  const lists = new Set<{ q: string; fire: () => void }>();
  vi.stubGlobal("matchMedia", (q: string) => {
    const motion = q.includes("prefers-reduced-motion");
    const min = Number(/min-width:\s*(\d+)px/.exec(q)?.[1]);
    const fns = new Set<() => void>();
    const mql = {
      media: q,
      get matches() {
        return motion ? reduced : width >= min;
      },
      addEventListener: (_: string, f: () => void) => fns.add(f),
      removeEventListener: (_: string, f: () => void) => fns.delete(f),
    };
    lists.add({ q, fire: () => fns.forEach((f) => f()) });
    return mql;
  });
  return (w: number) => {
    width = w;
    lists.forEach((l) => l.fire());
  };
}

function row(
  company: string,
  status: string[],
  n: number,
  over: Partial<TrackerRow> = {},
): TrackerRow {
  return {
    ref: { key: rowKey(company, over.title ?? ""), rowNumber: n },
    company,
    title: "",
    status,
    addedOn: "2026-11-30",
    updatedOn: "2026-12-16",
    extra: {},
    ...over,
  };
}

function snap(
  rows: TrackerRow[],
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My jobs", id: "s1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [...SEED_LABELS],
      categories: [...SEED_CATEGORIES],
      settings: { ...SEED_SETTINGS },
    },
    rows,
    unknownLabels: [],
    readOnly: false,
    loadedAt: NOW,
    stale: false,
    pendingWrites: 0,
    mainTabId: 7,
    ...over,
  };
}

const ACME = () =>
  row("Acme", ["Saved"], 2, {
    title: "Engineer",
    link: "https://acme.test/job",
    salary: "100k",
    notes: "hello",
    extra: { Source: "Referral" },
  });

type Handlers = Record<string, (p: never) => unknown>;

function mount(s: TrackerSnapshot, handlers: Handlers = {}) {
  let current = s;
  const calls: { method: string; params: unknown }[] = [];
  const rpc = vi.fn(async (method: string, params: unknown) => {
    calls.push({ method, params });
    const h = handlers[method];
    if (h) return h(params as never);
    if (method === "tracker.load" || method === "tracker.refresh")
      return current;
    if (method === "tracker.updateCells") return { status: "done", result: {} };
    return { status: "done", result: {} };
  });
  renderSection(
    Board as never,
    {},
    {
      rpc: rpc as never,
      snapshots: {
        read: async () => current,
        subscribe: () => () => {},
      } as never,
    },
  );
  return {
    calls: (m: string) =>
      calls.filter((c) => c.method === m).map((c) => c.params),
    set: (next: TrackerSnapshot) => (current = next),
  };
}

async function openAcme() {
  const card = must((await screen.findAllByText("Acme"))[0]?.closest("button"));
  await fireEvent.click(card);
  return await screen.findByRole("dialog", { name: "Job details" });
}

const field = (name: string | RegExp) =>
  screen.getByLabelText(name) as HTMLInputElement;
const datesText = () =>
  must(document.querySelector(".dates"))
    .textContent?.replace(/\s+/g, " ")
    .trim();
const PEN = "Change updated date";
/** A tracker whose sheet has an Updated on column, so the date can be set. */
const dated = (rows: TrackerRow[], over: Partial<TrackerSnapshot> = {}) => {
  const s = snap(rows, over);
  return { ...s, schema: { ...must(s.schema), columns: { "Updated on": 5 } } };
};
const dateInput = () => screen.getByLabelText("Updated") as HTMLInputElement;
const dialogEl = () => screen.queryByRole("dialog", { name: "Job details" });

let setWidth: (w: number) => void;
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  setWidth = stubWidth(1280);
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("panel-size", () => {
  const cases: [number, string, number][] = [
    [2400, "docked", 600],
    [2399, "docked", 540],
    [1800, "docked", 540],
    [1799, "overlay", 460],
    [900, "overlay", 460],
    [899, "full", 0],
  ];
  it.each(cases)("%i px is %s (%i)", (w, mode, width) => {
    stubWidth(w);
    const size = createPanelSize();
    expect(size.mode).toBe(mode);
    expect(size.width).toBe(width);
    size.destroy();
  });

  it("follows a resize and stops after destroy", () => {
    const set = stubWidth(1000);
    const size = createPanelSize();
    set(2000);
    expect(size.mode).toBe("docked");
    size.destroy();
    set(500);
    expect(size.mode).toBe("docked");
  });

  it("places the open panel by the window width", async () => {
    setWidth(1900);
    mount(snap([ACME()]));
    const panel = await openAcme();
    expect(panel.className).toContain("docked");
    expect(panel.style.width).toBe("540px");
    setWidth(1200);
    await waitFor(() => expect(panel.className).toContain("overlay"));
    expect(panel.style.width).toBe("460px");
    setWidth(600);
    await waitFor(() => expect(panel.className).toContain("full"));
  });
});

describe("panel motion", () => {
  afterEach(() => vi.restoreAllMocks());

  it("animates opening, not switching cards", async () => {
    setWidth = stubWidth(1280, false);
    const spy = spyAnimate();
    mount(snap([ACME(), row("Globex", ["Applied"], 3)]));
    await screen.findAllByText("Acme");
    expect(spy).not.toHaveBeenCalled();
    const panel = await openAcme();
    const on = () => spy.mock.contexts.filter((c) => c === panel).length;
    await waitFor(() => expect(on()).toBeGreaterThan(0));
    const before = on();
    const other = must(
      (await screen.findAllByText("Globex"))[0]?.closest("button"),
    );
    await fireEvent.click(other);
    await waitFor(() => expect(field("Company")).toBeTruthy());
    expect(on()).toBe(before);
  });
});

describe("Card panel", () => {
  it("shows the card's fields, column name and sheet link", async () => {
    mount(snap([ACME()]));
    await openAcme();
    expect(field("Company").value).toBe("Acme");
    expect(field("Title").value).toBe("Engineer");
    expect(field("Link").value).toBe("https://acme.test/job");
    expect(field("Salary").value).toBe("100k");
    expect(field("Notes").value).toBe("hello");
    expect(screen.getByText("· your column")).toBeTruthy();
    expect(field(/^Source/).value).toBe("Referral");
    expect(datesText()).toBe("Added 30 Nov 2026 · Updated 16 Dec 2026");
    expect(
      screen
        .getByRole("link", { name: "Open row in sheet ↗" })
        .getAttribute("href"),
    ).toBe("https://docs.google.com/spreadsheets/d/s1/edit#gid=7&range=2:2");
    expect(
      screen.getByRole("link", { name: "Open ↗" }).getAttribute("href"),
    ).toBe("https://acme.test/job");
  });

  it.each([
    [1280, true],
    [800, true],
    [2400, false],
  ])(
    "at %i px a drag moves the panel aside: %s; the drop brings it back",
    async (w, aside) => {
      setWidth(w);
      mount(snap([ACME(), row("Globex", ["Saved"], 3)]));
      const panel = await openAcme();
      const card = must(document.querySelector<HTMLElement>("article.card"));
      const dataTransfer = {
        setData: vi.fn(),
        setDragImage: vi.fn(),
        effectAllowed: "",
        dropEffect: "",
      };
      await fireEvent.dragStart(card, { dataTransfer });
      await waitFor(() =>
        expect(document.querySelector("article.dragging")).not.toBeNull(),
      );
      expect(panel.classList.contains("away")).toBe(aside);
      expect(panel.inert).toBe(aside);
      await fireEvent.dragEnd(card, { dataTransfer });
      await waitFor(() => expect(panel.classList.contains("away")).toBe(false));
      expect(panel.inert).toBe(false);
    },
  );

  it("puts Open ↗ on the Link line, after the text", async () => {
    mount(snap([ACME()]));
    await openAcme();
    const open = screen.getByRole("link", { name: "Open ↗" });
    expect(open.parentElement).toBe(field("Link").parentElement);
    expect(open.parentElement?.classList.contains("fade")).toBe(true);
  });

  it("shows a custom label in the Status field, listed and coloured as In progress", async () => {
    mount(snap([row("Acme", ["Contacted by Recruiter", "PO Interview"], 2)]));
    await openAcme();
    const select = screen.getByLabelText("Status") as HTMLSelectElement;
    const custom = must(
      [...select.querySelectorAll("option")].find(
        (o) => o.value === "PO Interview",
      ),
    );
    expect(custom.selected).toBe(true);
    expect(custom.closest("optgroup")?.getAttribute("label")).toBe(
      "In progress",
    );
    const inProgress = must(
      [...select.querySelectorAll("option")].find(
        (o) => o.value === "Tech interview",
      ),
    );
    expect(custom.getAttribute("style")).toBe(inProgress.getAttribute("style"));
    expect(custom.getAttribute("style")).not.toBe("");
  });

  it("saves on blur only when changed, and on Enter", async () => {
    const t = mount(snap([ACME()]));
    await openAcme();
    await fireEvent.blur(field("Salary"));
    expect(t.calls("tracker.updateCells")).toHaveLength(0);

    await fireEvent.input(field("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(field("Salary"));
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(1));
    expect(t.calls("tracker.updateCells")[0]).toMatchObject({
      changes: { Salary: "120k" },
      expected: { Salary: "100k" },
    });

    await fireEvent.input(field("Title"), { target: { value: "Staff" } });
    await fireEvent.keyDown(field("Title"), { key: "Enter" });
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(2));
    expect(t.calls("tracker.updateCells")[1]).toMatchObject({
      changes: { Title: "Staff" },
    });
  });

  it("does not save an empty Company", async () => {
    const t = mount(snap([ACME()]));
    await openAcme();
    expect(screen.queryByText("Required")).toBeNull();
    await fireEvent.input(field("Company"), { target: { value: "  " } });
    expect(screen.getByText("Required")).toBeTruthy();
    await fireEvent.blur(field("Company"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Company is required.",
    );
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("shows the duplicate notice and saves nothing", async () => {
    const t = mount(
      snap([ACME(), row("Globex", ["Saved"], 3, { title: "Engineer" })]),
    );
    await openAcme();
    await fireEvent.input(field("Company"), { target: { value: "Globex" } });
    await fireEvent.blur(field("Company"));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Already in your tracker",
    );
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("shows a Company formula read-only with its note", async () => {
    mount(snap([{ ...ACME(), formulas: ["Company"] }]));
    await openAcme();
    expect(screen.getByText("Formula in the sheet")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Company" })).toBeNull();
  });

  it("shows a formula cell read-only with its note", async () => {
    mount(snap([{ ...ACME(), formulas: ["Salary"] }]));
    await openAcme();
    expect(screen.getByText("Formula in the sheet")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: "Salary" })).toBeNull();
    expect(screen.getByText("100k")).toBeTruthy();
  });

  it("shows a typed user cell as sheet text, read-only with its note", async () => {
    mount(
      snap([
        {
          ...ACME(),
          extra: { Source: "Referral", Rating: "4.5" },
          typed: ["Rating"],
        },
      ]),
    );
    await openAcme();
    expect(screen.getByText("Number or date in the sheet")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /Rating/ })).toBeNull();
    expect(screen.getByText("4.5")).toBeTruthy();
    expect(field(/Source/)).toBeTruthy();
  });

  it("shows an empty typed cell read-only with its note", async () => {
    mount(snap([{ ...ACME(), extra: { Rating: "" }, typed: ["Rating"] }]));
    await openAcme();
    expect(screen.getByText("Number or date in the sheet")).toBeTruthy();
    expect(screen.queryByRole("textbox", { name: /Rating/ })).toBeNull();
  });

  it("a cell that is a formula and typed shows the formula note only", async () => {
    mount(
      snap([
        {
          ...ACME(),
          extra: { Rating: "4.5" },
          formulas: ["Rating"],
          typed: ["Rating"],
        },
      ]),
    );
    await openAcme();
    expect(screen.getByText("Formula in the sheet")).toBeTruthy();
    expect(screen.queryByText("Number or date in the sheet")).toBeNull();
  });

  it("shows a conflict with the sheet's value and Use my text", async () => {
    let n = 0;
    const t = mount(snap([ACME()]), {
      "tracker.updateCells": () =>
        n++ > 0
          ? { status: "done", result: {} }
          : {
              status: "failed",
              error: {
                code: "Conflict",
                message: "x",
                current: { Salary: "90k" },
              },
            },
    });
    await openAcme();
    await fireEvent.input(field("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(field("Salary"));
    expect(await screen.findByText("Changed in the sheet.")).toBeTruthy();
    expect(field("Salary").value).toBe("90k");
    expect(screen.getByText("120k")).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Use my text" }));
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(2));
    expect(t.calls("tracker.updateCells")[1]).toMatchObject({
      changes: { Salary: "120k" },
      expected: { Salary: "90k" },
    });
    await waitFor(() => expect(field("Salary").value).toBe("120k"));
  });

  it("Use my text keeps what was typed while the conflicting save was in flight", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    const t = mount(snap([ACME()]), {
      "tracker.updateCells": async () => {
        if (n++ > 0) return { status: "done", result: {} };
        await gate;
        return {
          status: "failed",
          error: { code: "Conflict", message: "x", current: { Salary: "90k" } },
        };
      },
    });
    await openAcme();
    await fireEvent.input(field("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(field("Salary"));
    await fireEvent.input(field("Salary"), { target: { value: "120k+bonus" } });
    release();
    expect(await screen.findByText("Changed in the sheet.")).toBeTruthy();
    expect(screen.getByText("120k+bonus")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Use my text" }));
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(2));
    expect(t.calls("tracker.updateCells")[1]).toMatchObject({
      changes: { Salary: "120k+bonus" },
    });
  });

  it("a status chosen in the select is a move", async () => {
    const t = mount(snap([ACME()]));
    await openAcme();
    const select = screen.getByLabelText("Status") as HTMLSelectElement;
    await fireEvent.change(select, { target: { value: "Applied" } });
    await waitFor(() => expect(t.calls("tracker.setStatus")).toHaveLength(1));
    expect(t.calls("tracker.setStatus")[0]).toMatchObject({ label: "Applied" });
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("lists the status history only with more than one label", async () => {
    mount(
      snap([ACME(), row("Globex", ["Saved", "Applied", "Phone screen"], 3)]),
    );
    await openAcme();
    expect(screen.queryByText("Status history")).toBeNull();
    await fireEvent.click(
      must((await screen.findByText("Globex")).closest("button")),
    );
    expect(await screen.findByText("Status history")).toBeTruthy();
    const items = screen.getAllByRole("listitem");
    expect(
      items.map((i) => i.textContent?.replace(/\s+/g, " ").trim()),
    ).toEqual(["Saved", "Applied", "Phone screen · current"]);
  });

  it("footer shows Saved, Saving… and the reason a change failed", async () => {
    let release: (v: unknown) => void = () => {};
    const t = mount(snap([ACME()]), {
      "tracker.updateCells": () => new Promise((r) => (release = r)),
    });
    await openAcme();
    const footer = () =>
      must(document.querySelector("footer"))
        .textContent?.replace(/\u00a0/g, " ")
        .trim();
    expect(footer()).toBe("✓ Saved");
    await fireEvent.input(field("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(field("Salary"));
    await waitFor(() => expect(screen.getByText("Saving…")).toBeTruthy());
    release({ status: "failed", error: { code: "Offline", message: "x" } });
    await waitFor(() => expect(footer()).toContain("Can't reach Google"));
    expect(t.calls("tracker.updateCells")).toHaveLength(1);
    expect(field("Salary").value).toBe("120k");
  });

  it("a re-read updates idle fields only", async () => {
    const t = mount(snap([ACME()]));
    await openAcme();
    await fireEvent.focus(field("Notes"));
    await fireEvent.input(field("Notes"), { target: { value: "typing" } });
    t.set(snap([{ ...ACME(), notes: "from sheet", salary: "200k" }]));
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(field("Salary").value).toBe("200k"));
    expect(field("Notes").value).toBe("typing");
  });

  it("panel of a vanished row says so and closes", async () => {
    const t = mount(snap([ACME(), row("Globex", ["Saved"], 3)]));
    await openAcme();
    t.set(snap([row("Globex", ["Saved"], 2)]));
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(
      await screen.findByText("This job is no longer in the tracker."),
    ).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(dialogEl()).toBeNull();
  });

  it("oversized value keeps the text and shows the reason", async () => {
    const t = mount(snap([ACME()]));
    await openAcme();
    const big = "x".repeat(5001);
    await fireEvent.input(field("Notes"), { target: { value: big } });
    await fireEvent.blur(field("Notes"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Too long: 5000 characters at most.",
    );
    expect(field("Notes").value).toBe(big);
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("ties the error and conflict blocks to the control and marks required fields", async () => {
    mount(snap([ACME(), row("Globex", ["Saved"], 3, { title: "Engineer" })]));
    await openAcme();
    expect(field("Notes").getAttribute("aria-describedby")).toBeNull();
    expect(field("Company").getAttribute("aria-required")).toBe("true");
    expect(field("Notes").getAttribute("aria-required")).toBe("false");

    await fireEvent.input(field("Notes"), {
      target: { value: "x".repeat(5001) },
    });
    await fireEvent.blur(field("Notes"));
    const err = await screen.findByRole("alert");
    expect(field("Notes").getAttribute("aria-describedby")).toBe(err.id);

    await fireEvent.input(field("Company"), { target: { value: "Globex" } });
    await fireEvent.blur(field("Company"));
    await waitFor(() =>
      expect(field("Company").getAttribute("aria-describedby")).toMatch(
        /-error$/,
      ),
    );
    const id = field("Company").getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(id)?.textContent).toContain(
      "Another job already has this company and title.",
    );
  });

  it("names the conflict block in aria-describedby", async () => {
    mount(snap([ACME()]), {
      "tracker.updateCells": () => ({
        status: "failed",
        error: { code: "Conflict", message: "x", current: { Salary: "90k" } },
      }),
    });
    await openAcme();
    await fireEvent.input(field("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(field("Salary"));
    const note = await screen.findByText("Changed in the sheet.");
    const id = field("Salary").getAttribute("aria-describedby") ?? "";
    expect(id).toMatch(/-conflict$/);
    expect(document.getElementById(id)?.contains(note)).toBe(true);
  });

  it("the pencil shows only when Updated on can be written", async () => {
    mount(snap([ACME()]));
    await openAcme();
    expect(screen.queryByRole("button", { name: PEN })).toBeNull();
    cleanup();
    mount(dated([ACME()], { readOnly: true }));
    await openAcme();
    expect(screen.queryByRole("button", { name: PEN })).toBeNull();
    cleanup();
    mount(dated([{ ...ACME(), formulas: ["Updated on"] }]));
    await openAcme();
    expect(screen.queryByRole("button", { name: PEN })).toBeNull();
    cleanup();
    mount(dated([ACME()]));
    await openAcme();
    expect(screen.getByRole("button", { name: PEN })).toBeTruthy();
  });

  it("a date picked in the calendar saves Updated on at once", async () => {
    const t = mount(dated([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: PEN }));
    const input = dateInput();
    expect(input.type).toBe("date");
    expect(input.value).toBe("2026-12-16");
    expect(input.max).toBe("2026-12-18");
    expect(document.activeElement).toBe(input);
    await fireEvent.change(input, { target: { value: "2026-12-10" } });
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(1));
    expect(t.calls("tracker.updateCells")[0]).toMatchObject({
      changes: { "Updated on": "2026-12-10" },
      expected: { "Updated on": "2026-12-16" },
    });
    expect(screen.queryByLabelText("Updated")).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: PEN }),
    );
  });

  it("a typed date waits for Enter", async () => {
    const t = mount(dated([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: PEN }));
    await fireEvent.keyDown(dateInput(), { key: "1" });
    await fireEvent.change(dateInput(), { target: { value: "2026-12-01" } });
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
    await fireEvent.keyDown(dateInput(), { key: "Enter" });
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(1));
    expect(t.calls("tracker.updateCells")[0]).toMatchObject({
      changes: { "Updated on": "2026-12-01" },
    });
  });

  it("Esc in the date field cancels and keeps the panel open; a future or unchanged date saves nothing", async () => {
    const t = mount(dated([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: PEN }));
    await fireEvent.input(dateInput(), { target: { value: "2026-12-01" } });
    await fireEvent.keyDown(dateInput(), { key: "Escape" });
    expect(screen.queryByLabelText("Updated")).toBeNull();
    expect(dialogEl()).not.toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: PEN }));
    await fireEvent.change(dateInput(), { target: { value: "2026-12-25" } });
    await fireEvent.click(screen.getByRole("button", { name: PEN }));
    await fireEvent.change(dateInput(), { target: { value: "2026-12-16" } });
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("view-only shows plain text, no inputs", async () => {
    mount(snap([ACME()], { readOnly: true }));
    await openAcme();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Acme", { selector: ".plain" })).toBeTruthy();
    expect(screen.getByText("hello")).toBeTruthy();
  });

  it("traps focus, Esc closes and returns focus to the card", async () => {
    mount(snap([ACME()]));
    const panel = await openAcme();
    await waitFor(() => expect(document.activeElement).toBe(panel));
    const items = [
      ...panel.querySelectorAll<HTMLElement>(
        "button, a[href], input, textarea, select",
      ),
    ];
    const last = must(items[items.length - 1]);
    last.focus();
    await fireEvent.keyDown(last, { key: "Tab" });
    expect(document.activeElement).toBe(items[0]);
    await fireEvent.keyDown(must(items[0]), { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);

    await fireEvent.keyDown(last, { key: "Escape" });
    expect(dialogEl()).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(
        document.querySelector("[data-key] button"),
      ),
    );
    expect(
      document.activeElement?.closest("[data-key]")?.getAttribute("data-key"),
    ).toBe(rowKey("Acme", "Engineer"));
  });

  it("the ✕ button closes the panel", async () => {
    mount(snap([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(dialogEl()).toBeNull();
  });

  it("a re-read while a field is focused but untouched takes the new value and saves nothing", async () => {
    const t = mount(snap([ACME()]));
    await openAcme();
    field("Notes").focus();
    t.set(snap([{ ...ACME(), notes: "from sheet" }]));
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(field("Notes").value).toBe("from sheet"));
    await fireEvent.blur(field("Notes"));
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("typed text over a sheet edit is sent against the old value and conflicts", async () => {
    const t = mount(snap([ACME()]), {
      "tracker.updateCells": () => ({
        status: "failed",
        error: {
          code: "Conflict",
          message: "x",
          current: { Notes: "from sheet" },
        },
      }),
    });
    await openAcme();
    field("Notes").focus();
    await fireEvent.input(field("Notes"), { target: { value: "mine" } });
    t.set(snap([{ ...ACME(), notes: "from sheet" }]));
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(t.calls("tracker.refresh").length).toBe(1));
    expect(field("Notes").value).toBe("mine");
    await fireEvent.blur(field("Notes"));
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(1));
    expect(t.calls("tracker.updateCells")[0]).toMatchObject({
      changes: { Notes: "mine" },
      expected: { Notes: "hello" },
    });
    expect(await screen.findByText("Changed in the sheet.")).toBeTruthy();
    expect(field("Notes").value).toBe("from sheet");
    expect(screen.getByRole("button", { name: "Use my text" })).toBeTruthy();
  });

  it("Esc saves an unsaved edit before closing", async () => {
    const t = mount(snap([ACME()]));
    await openAcme();
    field("Salary").focus();
    await fireEvent.input(field("Salary"), { target: { value: "120k" } });
    await fireEvent.keyDown(field("Salary"), { key: "Escape" });
    expect(dialogEl()).toBeNull();
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(1));
    expect(t.calls("tracker.updateCells")[0]).toMatchObject({
      changes: { Salary: "120k" },
    });
  });

  it("a Title that makes a duplicate shows the popup's notice and saves nothing", async () => {
    const t = mount(
      snap([ACME(), row("Acme", ["Saved"], 3, { title: "Staff" })]),
    );
    await openAcme();
    await fireEvent.input(field("Title"), { target: { value: "Staff" } });
    await fireEvent.blur(field("Title"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Already in your tracker");
    expect(alert.textContent).toContain(
      "Another job already has this company and title.",
    );
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("Enter on an unchanged field sends nothing", async () => {
    const t = mount(snap([ACME()]));
    await openAcme();
    await fireEvent.keyDown(field("Title"), { key: "Enter" });
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("footer says Waiting to save for a retrying write", async () => {
    mount(
      snap([ACME()], {
        pending: [
          {
            id: "p1",
            type: "updateCells",
            key: rowKey("Acme", "Engineer"),
            changes: { Salary: "1" },
            attempts: 2,
          },
        ],
      }),
    );
    await openAcme();
    expect(document.querySelector("footer")?.textContent?.trim()).toBe(
      "Waiting to save",
    );
  });

  it("returns focus to what opened the panel, e.g. the card's ⋮ button", async () => {
    mount(snap([ACME()]));
    const more = await screen.findByRole("button", { name: "Card menu" });
    more.focus();
    await fireEvent.click(
      must((await screen.findByText("Acme")).closest("button")),
    );
    await screen.findByRole("dialog", { name: "Job details" });
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(document.activeElement).toBe(more));
  });

  it("focuses the board when the opener's row vanished", async () => {
    const t = mount(snap([ACME(), row("Globex", ["Saved"], 3)]));
    const card = must((await screen.findByText("Acme")).closest("button"));
    card.focus();
    await fireEvent.click(card);
    await screen.findByRole("dialog", { name: "Job details" });
    t.set(snap([row("Globex", ["Saved"], 2)]));
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        document.querySelector("main[aria-label='Board']"),
      ),
    );
  });

  it("Esc closes the panel with focus on the board, not with a menu open", async () => {
    mount(snap([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: "Card menu" }));
    const menu = await screen.findByRole("menu");
    await fireEvent.keyDown(menu, { key: "Escape" });
    expect(dialogEl()).not.toBeNull();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await fireEvent.keyDown(document.body, { key: "Escape" });
    expect(dialogEl()).toBeNull();
  });

  describe("a press outside the panel", () => {
    const press = (el: Element) => fireEvent.pointerDown(el);

    it("on the board background (a column or the gap between) closes it", async () => {
      mount(snap([ACME(), row("Globex", ["Applied"], 3)]));
      await openAcme();
      const board = must(document.querySelector("main.board"));
      await press(must(board.querySelector(".col")));
      await waitFor(() => expect(dialogEl()).toBeNull());
      await openAcme();
      await press(board);
      await waitFor(() => expect(dialogEl()).toBeNull());
    });

    it("on a card, inside the panel or in the header bar keeps it open", async () => {
      mount(snap([ACME(), row("Globex", ["Applied"], 3)]));
      const panel = await openAcme();
      await press(must((await screen.findAllByText("Globex"))[0]));
      await press(field("Company"));
      await press(panel);
      await press(screen.getByRole("searchbox", { name: "Search jobs" }));
      expect(dialogEl()).not.toBeNull();
    });

    it("while a menu is open above it closes only that layer, not the panel", async () => {
      mount(snap([ACME()]));
      await openAcme();
      const menu = document.createElement("div");
      menu.setAttribute("role", "menu");
      document.body.append(menu);
      await press(must(document.querySelector("main.board")));
      expect(dialogEl()).not.toBeNull();
      menu.remove();
    });
  });

  it("history items carry a category dot", async () => {
    mount(snap([row("Globex", ["Saved", "Applied"], 2)]));
    await fireEvent.click(
      must((await screen.findByText("Globex")).closest("button")),
    );
    await screen.findByText("Status history");
    expect(document.querySelectorAll(".history .sh-dot")).toHaveLength(2);
  });

  it("Esc with the date filter open closes only the filter; a second Esc closes the panel", async () => {
    mount(snap([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: /Any date/ }));
    await screen.findByRole("dialog", { name: /date/i });
    await fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /date/i })).toBeNull(),
    );
    expect(dialogEl()).not.toBeNull();
    await fireEvent.keyDown(document.body, { key: "Escape" });
    expect(dialogEl()).toBeNull();
  });

  it("Esc in the add dialog closes only the dialog; a second Esc closes the panel", async () => {
    mount(snap([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: "Add job" }));
    const add = must(
      document.querySelector<HTMLDialogElement>("dialog.add-dialog"),
    );
    await waitFor(() => expect(add.open).toBe(true));
    await fireEvent.keyDown(add, { key: "Escape" });
    await waitFor(() => expect(add.open).toBe(false));
    expect(dialogEl()).not.toBeNull();
    await fireEvent.keyDown(document.body, { key: "Escape" });
    expect(dialogEl()).toBeNull();
  });

  it("Esc with the status filter open closes only the filter; a second Esc closes the panel", async () => {
    mount(snap([ACME()]));
    await openAcme();
    await fireEvent.click(
      screen.getByRole("button", { name: /status|saved|applied/i }),
    );
    await screen.findByRole("dialog", { name: "Status filter" });
    await fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Status filter" }),
      ).toBeNull(),
    );
    expect(dialogEl()).not.toBeNull();
    await fireEvent.keyDown(document.body, { key: "Escape" });
    expect(dialogEl()).toBeNull();
  });

  it("an Updated on conflict that answers after another card opened is not shown there", async () => {
    const releases: ((v: unknown) => void)[] = [];
    mount(dated([row("Acme", ["Saved"], 2), row("Globex", ["Saved"], 3)]), {
      "tracker.updateCells": () => new Promise((r) => releases.push(r)),
    });
    const open = async (name: string) =>
      fireEvent.click(must((await screen.findByText(name)).closest("button")));
    await open("Acme");
    await screen.findByRole("dialog", { name: "Job details" });
    await fireEvent.click(screen.getByRole("button", { name: PEN }));
    await fireEvent.input(dateInput(), { target: { value: "2026-12-01" } });
    await fireEvent.keyDown(dateInput(), { key: "Enter" });
    await waitFor(() => expect(releases).toHaveLength(1));
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await open("Globex");
    await waitFor(() => expect(field("Company").value).toBe("Globex"));
    releases[0]?.({
      status: "failed",
      error: { code: "Conflict", message: "x", current: { "Updated on": "x" } },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("Changed in the sheet.")).toBeNull();
  });

  it("Open details in the real card menu opens the panel; closing returns focus to ⋮", async () => {
    mount(snap([ACME()]));
    const more = await screen.findByRole("button", { name: "Card menu" });
    await fireEvent.click(more);
    await fireEvent.click(
      await screen.findByRole("menuitem", { name: "Open details" }),
    );
    const panel = await screen.findByRole("dialog", { name: "Job details" });
    await waitFor(() =>
      expect(panel.contains(document.activeElement)).toBe(true),
    );
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await waitFor(() => expect(document.activeElement).toBe(more));
  });

  it("text typed during an in-flight save is saved when it answers", async () => {
    const releases: ((v: unknown) => void)[] = [];
    const t = mount(snap([ACME()]), {
      "tracker.updateCells": () => new Promise((r) => releases.push(r)),
    });
    await openAcme();
    await fireEvent.input(field("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(field("Salary"));
    await waitFor(() => expect(releases).toHaveLength(1));
    await fireEvent.input(field("Salary"), { target: { value: "130k" } });
    await fireEvent.blur(field("Salary"));
    expect(t.calls("tracker.updateCells")).toHaveLength(1);
    releases[0]?.({ status: "done", result: {} });
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(2));
    expect(t.calls("tracker.updateCells")[1]).toMatchObject({
      changes: { Salary: "130k" },
      expected: { Salary: "120k" },
    });
    releases[1]?.({ status: "done", result: {} });
  });

  it("a follow-up save after the panel moved to another card names its own row", async () => {
    const releases: ((v: unknown) => void)[] = [];
    const t = mount(
      snap([row("Acme", ["Saved"], 2), row("Globex", ["Saved"], 3)]),
      {
        "tracker.updateCells": () => new Promise((r) => releases.push(r)),
      },
    );
    const open = async (name: string) =>
      fireEvent.click(must((await screen.findByText(name)).closest("button")));
    await open("Acme");
    await screen.findByRole("dialog", { name: "Job details" });
    await fireEvent.input(field("Salary"), { target: { value: "1" } });
    await fireEvent.blur(field("Salary"));
    await waitFor(() => expect(releases).toHaveLength(1));
    await fireEvent.input(field("Salary"), { target: { value: "2" } });
    await fireEvent.blur(field("Salary"));
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await open("Globex");
    await waitFor(() => expect(field("Company").value).toBe("Globex"));
    releases[0]?.({ status: "done", result: {} });
    await waitFor(() =>
      expect(t.calls("tracker.updateCells").length).toBeGreaterThan(1),
    );
    const refs = t
      .calls("tracker.updateCells")
      .map((p) => (p as { ref: { key: string } }).ref.key);
    expect(refs).toEqual([rowKey("Acme", ""), rowKey("Acme", "")]);
    releases[1]?.({ status: "done", result: {} });
  });

  it("a Company follow-up after a rename goes to the new key with the new text", async () => {
    const releases: ((v: unknown) => void)[] = [];
    const t = mount(snap([row("Acme", ["Saved"], 2)]), {
      "tracker.updateCells": () => new Promise((r) => releases.push(r)),
    });
    await openAcme();
    await fireEvent.input(field("Company"), { target: { value: "A2" } });
    await fireEvent.blur(field("Company"));
    await waitFor(() => expect(releases).toHaveLength(1));
    await fireEvent.input(field("Company"), { target: { value: "A3" } });
    await fireEvent.blur(field("Company"));
    t.set(snap([row("A2", ["Saved"], 2)]));
    releases[0]?.({ status: "done", result: {} });
    await waitFor(() => expect(releases).toHaveLength(2));
    expect(t.calls("tracker.updateCells")[1]).toMatchObject({
      ref: { key: rowKey("A2", "") },
      changes: { Company: "A3" },
      expected: { Company: "A2" },
    });
    releases[1]?.({ status: "done", result: {} });
  });

  describe("the panel follows its row", () => {
    const plain = (company: string, n: number) =>
      row(company, ["Saved"], n, { notes: "hello", salary: "100k" });
    const refresh = () =>
      fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    const updates = (t: ReturnType<typeof mount>) =>
      t.calls("tracker.updateCells") as {
        ref: { key: string };
        changes: Record<string, string>;
      }[];

    it("a second edit after a Company rename is saved to the renamed row", async () => {
      const t = mount(snap([plain("Acme", 2)]));
      await openAcme();
      await fireEvent.input(field("Company"), {
        target: { value: "Acme Inc" },
      });
      t.set(snap([plain("Acme Inc", 2)]));
      await fireEvent.blur(field("Company"));
      await waitFor(() => expect(updates(t)).toHaveLength(1));
      await refresh();
      await waitFor(() => expect(field("Company").value).toBe("Acme Inc"));
      await fireEvent.input(field("Company"), {
        target: { value: "Acme Corp" },
      });
      t.set(snap([plain("Acme Corp", 2)]));
      await fireEvent.blur(field("Company"));
      await waitFor(() => expect(updates(t)).toHaveLength(2));
      expect(updates(t)[1]?.ref.key).toBe(rowKey("Acme Inc", ""));
      await waitFor(() => expect(field("Company").value).toBe("Acme Corp"));
      expect(
        screen.queryByText("This job is no longer in the tracker."),
      ).toBeNull();
    });

    it("Notes, rename, Notes again saves the third edit", async () => {
      const t = mount(snap([plain("Acme", 2)]));
      await openAcme();
      await fireEvent.input(field("Notes"), { target: { value: "one" } });
      await fireEvent.blur(field("Notes"));
      await waitFor(() => expect(updates(t)).toHaveLength(1));
      await fireEvent.input(field("Company"), {
        target: { value: "Acme Inc" },
      });
      t.set(snap([{ ...plain("Acme Inc", 2), notes: "one" }]));
      await fireEvent.blur(field("Company"));
      await waitFor(() => expect(updates(t)).toHaveLength(2));
      await refresh();
      await waitFor(() => expect(field("Company").value).toBe("Acme Inc"));
      await fireEvent.input(field("Notes"), { target: { value: "three" } });
      await fireEvent.blur(field("Notes"));
      await waitFor(() => expect(updates(t)).toHaveLength(3));
      expect(updates(t)[2]).toMatchObject({
        ref: { key: rowKey("Acme Inc", "") },
        changes: { Notes: "three" },
      });
    });

    it("text being typed survives a re-sort", async () => {
      const t = mount(snap([plain("Zed", 2), plain("Acme", 3)]));
      await openAcme();
      field("Notes").focus();
      await fireEvent.input(field("Notes"), { target: { value: "typing" } });
      t.set(snap([plain("Acme", 2), plain("Zed", 3)]));
      await refresh();
      await new Promise((r) => setTimeout(r, 0));
      expect(field("Notes").value).toBe("typing");
      expect(document.activeElement).toBe(field("Notes"));
      await fireEvent.blur(field("Notes"));
      await waitFor(() => expect(updates(t)).toHaveLength(1));
      expect(updates(t)[0]).toMatchObject({
        ref: { key: rowKey("Acme", ""), rowNumber: 2 },
        changes: { Notes: "typing" },
      });
    });

    it("the panel of a card the search hides keeps its column name and says Waiting to save", async () => {
      mount(
        snap([plain("Acme", 2)], {
          pending: [
            {
              id: "p1",
              type: "updateCells",
              key: rowKey("Acme", ""),
              changes: { Salary: "1" },
              attempts: 2,
            },
          ],
        }),
      );
      await openAcme();
      const col = () =>
        screen.getByRole("dialog").querySelector(".col")?.textContent;
      expect(col()).toBe("Saved");
      await fireEvent.input(screen.getByLabelText("Search jobs"), {
        target: { value: "zzz" },
      });
      await waitFor(() =>
        expect(screen.queryAllByText("Acme")).toHaveLength(0),
      );
      expect(col()).toBe("Saved");
      expect(document.querySelector("footer")?.textContent?.trim()).toBe(
        "Waiting to save",
      );
    });

    it("a late save answers after a rename", async () => {
      const releases: ((v: unknown) => void)[] = [];
      const t = mount(snap([plain("Acme", 2)]), {
        "tracker.updateCells": () => new Promise((r) => releases.push(r)),
      });
      await openAcme();
      await fireEvent.input(field("Notes"), { target: { value: "one" } });
      await fireEvent.blur(field("Notes"));
      await waitFor(() => expect(releases).toHaveLength(1));
      await fireEvent.input(field("Notes"), { target: { value: "two" } });
      await fireEvent.blur(field("Notes"));
      await fireEvent.input(field("Company"), {
        target: { value: "Acme Inc" },
      });
      t.set(snap([plain("Acme Inc", 2)]));
      await fireEvent.blur(field("Company"));
      await waitFor(() => expect(releases).toHaveLength(2));
      releases[0]?.({
        status: "failed",
        error: { code: "Offline", message: "x" },
      });
      await waitFor(() => expect(releases).toHaveLength(3));
      expect(updates(t)[2]).toMatchObject({
        ref: { key: rowKey("Acme Inc", "") },
        changes: { Notes: "two" },
      });
      releases[1]?.({ status: "done", result: {} });
      releases[2]?.({ status: "done", result: {} });
      await waitFor(() =>
        expect(document.querySelector("footer")?.textContent).toContain(
          "Saved",
        ),
      );
    });

    it("a save from an earlier open does not change the footer of the card open now", async () => {
      const releases: ((v: unknown) => void)[] = [];
      const t = mount(snap([plain("Acme", 2), plain("Globex", 3)]), {
        "tracker.updateCells": () => new Promise((r) => releases.push(r)),
      });
      const footer = () => document.querySelector("footer")?.textContent;
      await openAcme();
      await fireEvent.input(field("Salary"), { target: { value: "1" } });
      await fireEvent.blur(field("Salary"));
      await waitFor(() => expect(releases).toHaveLength(1));
      await fireEvent.click(
        must((await screen.findByText("Globex")).closest("button")),
      );
      await waitFor(() => expect(field("Company").value).toBe("Globex"));
      expect(footer()).toContain("Saved");
      releases[0]?.({
        status: "failed",
        error: { code: "Offline", message: "x" },
      });
      expect(
        await screen.findByText(/change to Acme couldn't be saved/i),
      ).toBeTruthy();
      expect(footer()).toContain("Saved");
      expect(footer()).not.toContain("Can't reach");
      expect(updates(t)).toHaveLength(1);
    });

    it("an edit in a card opened after another saves to that card", async () => {
      const t = mount(snap([plain("Acme", 2), plain("Globex", 3)]));
      await openAcme();
      await fireEvent.click(
        must((await screen.findByText("Globex")).closest("button")),
      );
      await waitFor(() => expect(field("Company").value).toBe("Globex"));
      await fireEvent.input(field("Notes"), { target: { value: "n" } });
      await fireEvent.blur(field("Notes"));
      await waitFor(() => expect(updates(t)).toHaveLength(1));
      expect(updates(t)[0]?.ref.key).toBe(rowKey("Globex", ""));
    });

    it("a rename onto another job shows the panel's hint", async () => {
      const t = mount(snap([plain("Acme", 2), plain("Globex", 3)]));
      await openAcme();
      await fireEvent.input(field("Company"), { target: { value: "Globex" } });
      await fireEvent.blur(field("Company"));
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toContain(
        "Another job already has this company and title.",
      );
      expect(alert.textContent).not.toContain("Change the company or title");
      expect(updates(t)).toHaveLength(0);
    });
  });
});
