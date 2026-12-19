// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { tick } from "svelte";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { reduceMotion, spyAnimate } from "../../../test/helpers/motion";
import { renderSection } from "../../../test/helpers/services";
import type { TrackerSnapshot } from "../../service/snapshot";
import { SEED_CATEGORIES } from "../../tracker/categories";
import { rowKey } from "../../tracker/keys";
import { SEED_LABELS } from "../../tracker/labels";
import { SEED_SETTINGS } from "../../tracker/settings";
import type { TrackerRow } from "../../tracker/types";
import Board from "./Board.svelte";
import type { BoardController } from "./controller.svelte";
import NoticeLine from "./NoticeLine.svelte";

const NOW = new Date(2026, 11, 18, 14, 5).getTime();
const LOADED = new Date(2026, 11, 18, 14, 5).getTime();

function row(
  company: string,
  status: string[],
  n: number,
  over: Partial<TrackerRow> = {},
): TrackerRow {
  return {
    ref: { key: rowKey(company, ""), rowNumber: n },
    company,
    title: "",
    status,
    updatedOn: "2026-12-17",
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
    loadedAt: LOADED,
    stale: false,
    pendingWrites: 0,
    ...over,
  };
}

const base = () => [
  row("Acme", ["Saved"], 2, { title: "Engineer", notes: "x" }),
  row("Globex", ["Applied"], 3),
  row("Old Co", ["Applied"], 4, { updatedOn: "2026-11-01" }),
  row("Done Inc", ["Rejected"], 5),
];

function mount(s: TrackerSnapshot, extra: Record<string, unknown> = {}) {
  const rpc = vi.fn(async () => s);
  renderSection(
    Board as never,
    {},
    {
      rpc: rpc as never,
      snapshots: {
        read: async () => s,
        subscribe: () => () => {},
        ...extra,
      } as never,
    },
  );
  return rpc;
}

const column = (name: string) => screen.getByRole("region", { name });

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  reduceMotion();
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Board layout", () => {
  it("renders columns, counts and the header count", async () => {
    mount(snap(base()));
    await screen.findByText("4 jobs · 14:05");
    expect(within(column("Saved")).getByText("Acme")).toBeTruthy();
    expect(within(column("Applied")).getAllByRole("article")).toHaveLength(2);
    expect(
      within(column("Applied")).getByRole("heading").nextElementSibling
        ?.textContent,
    ).toBe("2");
    expect(within(column("Applied")).getByText("1d")).toBeTruthy();
  });

  it("puts the count in the filter group with the date filter it reports on", async () => {
    mount(snap(base()));
    const count = await screen.findByText("4 jobs · 14:05");
    const group = count.closest(".filters") as HTMLElement | null;
    expect(group).not.toBeNull();
    expect(
      within(group as HTMLElement).getByRole("button", { name: /Any date/ }),
    ).toBeTruthy();
  });

  it("draws the collapse button as an svg chevron, not a text glyph", async () => {
    mount(snap(base()));
    await fireEvent.click(
      await screen.findByRole("button", { name: /Expand Closed/ }),
    );
    const fold = screen.getByRole("button", { name: "Collapse Closed" });
    expect(fold.querySelector("svg")).not.toBeNull();
    expect(fold.textContent?.trim()).toBe("");
    expect(fold.textContent).not.toContain("⟨");
  });

  it("shows the tracker name linking to the sheet", async () => {
    mount(snap(base()));
    const a = await screen.findByRole("link", { name: /My jobs/ });
    expect(a.getAttribute("href")).toBe(
      "https://docs.google.com/spreadsheets/d/s1/edit",
    );
  });

  it("keeps the last column collapsed, expands it and remembers the choice", async () => {
    mount(snap(base()));
    const strip = await screen.findByRole("button", { name: /Expand Closed/ });
    expect(screen.queryByText("Done Inc")).toBeNull();
    await fireEvent.click(strip);
    expect(within(column("Closed")).getByText("Done Inc")).toBeTruthy();
    await waitFor(async () => {
      const v = await fakeBrowser.storage.local.get("sh:board");
      expect((v["sh:board"] as { lastExpanded: boolean }).lastExpanded).toBe(
        true,
      );
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Collapse Closed" }),
    );
    await screen.findByRole("button", { name: /Expand Closed/ });
  });

  describe("motion", () => {
    const grown = (spy: {
      mock: { calls: unknown[][]; contexts: unknown[] };
    }) =>
      spy.mock.calls
        .map((c, i) => ({
          node: spy.mock.contexts[i] as Element,
          ms: (c[1] as { duration: number }).duration,
        }))
        .filter((a) => a.ms > 0);

    afterEach(() => {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    });

    it("animates the new column on expand, not on first load", async () => {
      vi.unstubAllGlobals();
      const spy = spyAnimate();
      mount(snap(base()));
      const strip = await screen.findByRole("button", {
        name: /Expand Closed/,
      });
      expect(spy).not.toHaveBeenCalled();
      await fireEvent.click(strip);
      const col = column("Closed");
      await waitFor(() =>
        expect(grown(spy).some((a) => a.node === col)).toBe(true),
      );
    });

    it("does not animate under reduced motion", async () => {
      reduceMotion();
      const spy = spyAnimate();
      mount(snap(base()));
      await fireEvent.click(
        await screen.findByRole("button", { name: /Expand Closed/ }),
      );
      await screen.findByRole("button", { name: "Collapse Closed" });
      expect(grown(spy)).toHaveLength(0);
    });
  });

  it("restores an expanded last column", async () => {
    await fakeBrowser.storage.local.set({
      "sh:board": { date: { kind: "any" }, lastExpanded: true },
    });
    mount(snap(base()));
    await screen.findByRole("button", { name: "Collapse Closed" });
  });

  it("the search field hints at what it searches", async () => {
    mount(snap(base()));
    await screen.findByText("4 jobs · 14:05");
    expect(
      (screen.getByLabelText("Search jobs") as HTMLInputElement).placeholder,
    ).toBe("Search company, title, link, notes");
  });

  it("filters by search, Clear resets search and date", async () => {
    mount(snap(base()));
    await screen.findByText("4 jobs · 14:05");
    await fireEvent.input(screen.getByLabelText("Search jobs"), {
      target: { value: "acme" },
    });
    await screen.findByText("1 of 4 jobs · 14:05");
    expect(within(column("Applied")).getByText("No matches")).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: /Any date/ }));
    await fireEvent.click(screen.getByRole("button", { name: /Last 7 days/ }));
    await fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    await screen.findByText("4 jobs · 14:05");
    expect(
      (screen.getByLabelText("Search jobs") as HTMLInputElement).value,
    ).toBe("");
    expect(screen.getByRole("button", { name: /Any date/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });

  describe("status filter", () => {
    const open = async () => {
      await screen.findByText("4 jobs · 14:05");
      await fireEvent.click(screen.getByRole("button", { name: /Any status/ }));
      return screen.getByRole("dialog", { name: "Status filter" });
    };
    const tick = (dlg: HTMLElement, name: string) =>
      fireEvent.click(within(dlg).getByRole("checkbox", { name }));

    it("shows only the picked statuses, Clear resets, the button names the choice", async () => {
      mount(snap(base()));
      const dlg = await open();
      await tick(dlg, "Saved");
      await screen.findByText("1 of 4 jobs · 14:05");
      expect(screen.getByRole("button", { name: /^Saved/ })).toBeTruthy();
      await tick(dlg, "Applied");
      await screen.findByText("3 of 4 jobs · 14:05");
      expect(screen.getByRole("button", { name: /2 statuses/ })).toBeTruthy();
      expect(within(column("Saved")).getByText("Acme")).toBeTruthy();
      expect(within(column("Applied")).getByText("Globex")).toBeTruthy();
      await fireEvent.click(screen.getByRole("button", { name: "Clear" }));
      await screen.findByText("4 jobs · 14:05");
      expect(screen.getByRole("button", { name: /Any status/ })).toBeTruthy();
    });

    it("exposes each category group as a named group", async () => {
      mount(snap(base()));
      const dlg = await open();
      const g = within(dlg).getByRole("group", { name: "Saved" });
      expect(within(g).getByRole("checkbox", { name: "Saved" })).toBeTruthy();
    });

    it("closes on Esc with focus back on the button, and on an outside click", async () => {
      mount(snap(base()));
      await open();
      const btn = screen.getByRole("button", { name: /Any status/ });
      expect(btn.getAttribute("aria-expanded")).toBe("true");
      await fireEvent.keyDown(window, { key: "Escape" });
      expect(
        screen.queryByRole("dialog", { name: "Status filter" }),
      ).toBeNull();
      expect(document.activeElement).toBe(btn);
      await fireEvent.click(btn);
      await fireEvent.click(document.body);
      expect(
        screen.queryByRole("dialog", { name: "Status filter" }),
      ).toBeNull();
    });

    it("offers No status only when a row has none, and Other for unknown labels", async () => {
      mount(snap(base(), { unknownLabels: ["Ghosted"] }));
      let dlg = await open();
      expect(
        within(dlg).queryByRole("checkbox", { name: "No status" }),
      ).toBeNull();
      expect(
        within(dlg).getByRole("checkbox", { name: "Ghosted" }),
      ).toBeTruthy();
      cleanup();
      mount(snap([...base(), row("Blank", [], 6)]));
      dlg = await (async () => {
        await screen.findByText("5 jobs · 14:05");
        await fireEvent.click(
          screen.getByRole("button", { name: /Any status/ }),
        );
        return screen.getByRole("dialog", { name: "Status filter" });
      })();
      await tick(dlg, "No status");
      await screen.findByText("1 of 5 jobs · 14:05");
    });

    it("matches case-insensitively and a vanished selection filters everything out but stays on the button", async () => {
      await fakeBrowser.storage.local.set({
        "sh:board": {
          date: { kind: "any" },
          statuses: ["applied"],
          lastExpanded: false,
        },
      });
      mount(snap(base()));
      await screen.findByText("2 of 4 jobs · 14:05");
      cleanup();
      await fakeBrowser.storage.local.set({
        "sh:board": {
          date: { kind: "any" },
          statuses: ["Gone"],
          lastExpanded: false,
        },
      });
      mount(snap(base()));
      await screen.findByText("0 of 4 jobs · 14:05");
      expect(screen.getByRole("button", { name: /^Gone/ })).toBeTruthy();
    });

    it("lists a vanished selection so it can be unticked", async () => {
      await fakeBrowser.storage.local.set({
        "sh:board": { date: { kind: "any" }, statuses: ["Gone"] },
      });
      mount(snap(base()));
      await screen.findByText("0 of 4 jobs · 14:05");
      await fireEvent.click(screen.getByRole("button", { name: /^Gone/ }));
      const dlg = screen.getByRole("dialog", { name: "Status filter" });
      await fireEvent.click(
        within(dlg).getByRole("checkbox", { name: "Gone" }),
      );
      await screen.findByText("4 jobs · 14:05");
      expect(screen.getByRole("button", { name: /Any status/ })).toBeTruthy();
    });

    it("renders a category named Other next to the built-in Other group", async () => {
      const s = snap(base(), { unknownLabels: ["Ghosted"] });
      const sc = s.schema;
      if (sc === null) throw new Error("no schema");
      sc.categories = [
        ...sc.categories,
        { name: "Other", color: null, meaning: "" },
      ];
      sc.labels = [...sc.labels, { label: "Odd", category: "Other" }];
      sc.settings = { ...sc.settings, boardColumns: "Saved, Applied, Other" };
      mount(s);
      await screen.findByText("4 jobs · 14:05");
      await fireEvent.click(screen.getByRole("button", { name: /Any status/ }));
      const dlg = screen.getByRole("dialog", { name: "Status filter" });
      expect(within(dlg).getByRole("checkbox", { name: "Odd" })).toBeTruthy();
      expect(
        within(dlg).getByRole("checkbox", { name: "Ghosted" }),
      ).toBeTruthy();
      expect(within(dlg).getAllByText("Other")).toHaveLength(2);
    });
  });

  it("says No jobs in an empty unfiltered column", async () => {
    mount(snap([row("Acme", ["Saved"], 2)]));
    await screen.findByText("1 job · 14:05");
    expect(within(column("Applied")).getByText("No jobs")).toBeTruthy();
  });

  it("date popover lists the choices and the stale option with its exact count", async () => {
    const stale = (n: number) =>
      row(`Stale ${n}`, ["Applied"], 10 + n, { updatedOn: "2026-10-01" });
    mount(snap([...base(), stale(1), stale(2)]));
    await fireEvent.click(
      await screen.findByRole("button", { name: /Any date/ }),
    );
    const dlg = screen.getByRole("dialog", { name: "Date filter" });
    for (const t of [
      "Any date",
      "Today",
      "Last 7 days",
      "Last 14 days",
      "Last 30 days",
      "Last 90 days",
      "This month",
      "Last month",
      "Custom range",
    ])
      expect(
        within(dlg).getByRole("button", { name: new RegExp(`^${t}`) }),
      ).toBeTruthy();
    const opt = within(dlg).getByRole("button", {
      name: /⚠ 14\+ days · stale/,
    });
    expect(opt.querySelector(".rng")?.textContent).toBe("3");
    await fireEvent.click(opt);
    expect(
      screen.getByRole("button", { name: /⚠ No change 14\+ days/ }),
    ).toBeTruthy();
    expect(within(column("Applied")).queryByText("Globex")).toBeNull();
    expect(within(column("Applied")).getByText("Old Co")).toBeTruthy();
  });

  it("hides the stale option under Added on", async () => {
    mount(snap(base()));
    await fireEvent.click(
      await screen.findByRole("button", { name: /Any date/ }),
    );
    await fireEvent.click(screen.getByRole("button", { name: "Added on" }));
    expect(screen.queryByRole("button", { name: /stale/ })).toBeNull();
  });

  it("shows notices by priority with their action", async () => {
    mount(
      snap(base(), {
        readOnly: true,
        pendingWrites: 2,
        error: { code: "Offline", message: "x" },
      }),
    );
    await screen.findByText(/is view-only/);
    expect(
      [...document.querySelectorAll('[role="status"]')].some((el) =>
        el.textContent?.includes("is view-only"),
      ),
    ).toBe(true);
    expect(screen.queryByText(/waiting to be saved/)).toBeNull();
    await fireEvent.click(
      within(document.querySelector(".notice") as HTMLElement).getByRole(
        "button",
        { name: "Settings" },
      ),
    );
    expect(location.hash).toBe("#settings");
  });

  it("shows the waiting-changes notice", async () => {
    mount(snap(base(), { pendingWrites: 2, waitingWrites: 2 }));
    await screen.findByText(/2 changes waiting to be saved/);
    const notice = document.querySelector(".notice") as HTMLElement;
    expect(within(notice).queryByRole("button")).toBeNull();
  });

  it("hides Add job on a view-only tracker", async () => {
    mount(snap(base(), { readOnly: true }));
    await screen.findByText(/is view-only/);
    expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
  });

  it("shows Add job otherwise", async () => {
    mount(snap(base()));
    expect(await screen.findByRole("button", { name: "Add job" })).toBeTruthy();
  });

  it("card shows Waiting to save, and fades a saving write", async () => {
    mount(
      snap(base(), {
        pending: [
          {
            id: "p1",
            type: "setStatus",
            key: rowKey("Acme", ""),
            label: "Applied",
            attempts: 0,
          },
          {
            id: "p2",
            type: "setStatus",
            key: rowKey("Globex", ""),
            label: "Saved",
            attempts: 2,
          },
        ],
      }),
    );
    await screen.findByText("4 jobs · 14:05");
    const acme = screen.getByText("Acme").closest("article") as HTMLElement;
    expect(acme.classList.contains("saving")).toBe(true);
    const globex = screen.getByText("Globex").closest("article") as HTMLElement;
    expect(within(globex).getByText("Waiting to save")).toBeTruthy();
  });

  it("renders a future Updated on as today", async () => {
    mount(snap([row("Acme", ["Saved"], 2, { updatedOn: "2027-01-01" })]));
    const card = (await screen.findByText("Acme")).closest(
      "article",
    ) as HTMLElement;
    expect(within(card).getByText("today")).toBeTruthy();
  });

  it("shows Whole company for a company-only row and the stale mark", async () => {
    mount(snap(base()));
    await screen.findByText("Old Co");
    expect(within(column("Applied")).getAllByText("Whole company").length).toBe(
      2,
    );
    expect(within(column("Applied")).getByText("⚠ 47d")).toBeTruthy();
  });

  it("clicking a card selects it", async () => {
    mount(snap(base()));
    const body = await screen.findByRole("button", { name: /Acme/ });
    await fireEvent.click(body);
    await waitFor(() =>
      expect(
        screen.getByText("Acme").closest("article")?.classList.contains("sel"),
      ).toBe(true),
    );
  });

  it("toasts are the polite live region", async () => {
    mount(snap(base()));
    await screen.findByText("4 jobs · 14:05");
    const live = document.querySelector("[aria-live='polite']");
    expect(live).not.toBeNull();
    expect(live?.getAttribute("role")).toBe("status");
  });

  it("keeps the card menu button on a view-only tracker", async () => {
    mount(snap(base(), { readOnly: true }));
    await screen.findByText("Acme");
    expect(screen.getAllByRole("button", { name: "Card menu" }).length).toBe(3);
  });

  it("gives every icon button a tooltip", async () => {
    mount(snap(base()));
    await screen.findByText("Acme");
    for (const name of ["Card menu", "Expand Closed"]) {
      const b = screen.getAllByRole("button", {
        name: new RegExp(name),
      })[0] as HTMLElement;
      expect(b.getAttribute("title")).toContain(name);
    }
    await fireEvent.click(
      screen.getByRole("button", { name: /Expand Closed/ }),
    );
    expect(
      screen
        .getByRole("button", { name: "Collapse Closed" })
        .getAttribute("title"),
    ).toBe("Collapse Closed");
  });

  it("gives Refresh and Settings a CSS tooltip saying what they do, not a title", async () => {
    mount(snap(base()));
    await screen.findByText("Acme");
    const refresh = screen.getByRole("button", { name: "Refresh" });
    expect(refresh.getAttribute("data-tip")).toBe("Reload from sheet");
    expect(refresh.hasAttribute("title")).toBe(false);
    const settings = screen.getByRole("button", { name: "Settings" });
    expect(settings.getAttribute("data-tip")).toBe("Settings");
    expect(settings.hasAttribute("title")).toBe(false);
  });

  it("draws Refresh and Settings as 22px SVG icons", async () => {
    mount(snap(base()));
    await screen.findByRole("button", { name: "Settings" });
    for (const name of ["Settings", "Refresh"]) {
      const btn = screen.getByRole("button", { name });
      expect(btn.querySelector("svg")?.getAttribute("aria-hidden")).toBe(
        "true",
      );
      expect(btn.textContent?.trim()).toBe("");
    }
    const src = readFileSync("src/ui/kit/IconButton.svelte", "utf8");
    const rule = src.split(".icon-btn :global(svg) {")[1]?.split("}")[0] ?? "";
    expect(rule).toContain("width: 22px");
    expect(rule).toContain("height: 22px");
  });

  it("the card button keeps its content as its name (age, status)", async () => {
    mount(snap(base()));
    const body = (await screen.findByText("Acme")).closest(
      "button",
    ) as HTMLElement;
    expect(body.hasAttribute("aria-label")).toBe(false);
    expect(body.textContent).toContain("1d");
  });
});

describe("before and after the first load", () => {
  it("shows empty outlines until the first load ends", async () => {
    const never = new Promise<never>(() => {});
    renderSection(
      Board as never,
      {},
      {
        rpc: (() => never) as never,
        snapshots: { read: () => never, subscribe: () => () => {} } as never,
      },
    );
    await waitFor(() =>
      expect(document.querySelectorAll(".outline").length).toBe(4),
    );
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("a failed first load shows the error with Try again, which re-runs the load", async () => {
    const s = snap(base());
    let fail = true;
    const rpc = vi.fn(async () => {
      if (fail) throw { code: "Offline", message: "x" };
      return s;
    });
    renderSection(
      Board as never,
      {},
      {
        rpc: rpc as never,
        snapshots: {
          read: async () => null,
          subscribe: () => () => {},
        } as never,
      },
    );
    const alert = await screen.findByRole("alert");
    expect(
      within(alert).getByRole("button", { name: "Try again" }),
    ).toBeTruthy();
    fail = false;
    await fireEvent.click(
      within(alert).getByRole("button", { name: "Try again" }),
    );
    await screen.findByText("4 jobs · 14:05");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(rpc.mock.calls.length).toBeGreaterThanOrEqual(2);
  });
});

const must = <T>(v: T | undefined | null, what: string): T => {
  if (v == null) throw new Error(`missing ${what}`);
  return v;
};

function mountFailing(error: unknown, props: Record<string, unknown> = {}) {
  const rpc = vi.fn(async () => {
    throw error;
  });
  renderSection(Board as never, props, {
    rpc: rpc as never,
    snapshots: { read: async () => null, subscribe: () => () => {} } as never,
  });
  return rpc;
}

describe("board first-load failure (PRD §4)", () => {
  it("NotConfigured shows nothing: the shell switches to set-up", async () => {
    const rpc = mountFailing({ code: "NotConfigured", message: "x" });
    await waitFor(() => expect(rpc).toHaveBeenCalled());
    await must(rpc.mock.results[0], "rpc call").value.catch(() => {});
    await tick();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(document.querySelectorAll(".outline").length).toBeGreaterThan(0);
  });

  it("onunconfigured is called once for NotConfigured and not for Offline", async () => {
    const some = vi.fn();
    const rpc = mountFailing(
      { code: "NotConfigured", message: "x" },
      { onunconfigured: some },
    );
    await waitFor(() => expect(some).toHaveBeenCalledTimes(1));
    await must(rpc.mock.results[0], "rpc call").value.catch(() => {});
    await tick();
    expect(some).toHaveBeenCalledTimes(1);
    cleanup();
    const other = vi.fn();
    const rpc2 = mountFailing(
      { code: "Offline", message: "x" },
      { onunconfigured: other },
    );
    await screen.findByRole("alert");
    await must(rpc2.mock.results[0], "rpc call").value.catch(() => {});
    await tick();
    expect(other).not.toHaveBeenCalled();
  });
});

describe("NoticeLine", () => {
  const ctl = (over: object) =>
    ({
      snapshot: null,
      notice: null,
      loadError: null,
      refresh: vi.fn(),
      ...over,
    }) as unknown as BoardController;

  it("does not throw for a load error that is undefined", () => {
    renderSection(NoticeLine, {
      ctl: ctl({ loadError: undefined }),
      rpc: vi.fn(),
    });
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });
});

describe("duplicate rows", () => {
  it("a column with two Acme / Engineer rows renders both cards and the count 2", async () => {
    const dup = (n: number) =>
      row("Acme", ["Saved"], n, {
        ref: { key: rowKey("Acme", "Engineer"), rowNumber: n },
        title: "Engineer",
        updatedOn: "2026-12-16",
      });
    mount(snap([dup(2), dup(3)], { mainTabId: 7 }));
    const col = await screen.findByRole("region", { name: "Saved" });
    expect(within(col).getAllByText("Acme")).toHaveLength(2);
    expect(col.querySelector("header .n")?.textContent).toBe("2");
    const notes = within(col).getAllByText("Duplicate row");
    expect(notes).toHaveLength(2);
    expect(notes[0]?.getAttribute("title")).toBe(
      "Two rows share this company and title. Edit one of them in the sheet.",
    );
  });
});
