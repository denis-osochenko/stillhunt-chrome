// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  boardRows,
  column,
  mount,
  NOW,
  row,
  snap,
} from "@@/test/helpers/board";
import { reduceMotion, spyAnimate } from "@@/test/helpers/motion";
import { rowKey } from "@/tracker/keys";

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
    mount(snap(boardRows()));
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
    mount(snap(boardRows()));
    const count = await screen.findByText("4 jobs · 14:05");
    const group = count.closest(".filters") as HTMLElement | null;
    expect(group).not.toBeNull();
    expect(
      within(group as HTMLElement).getByRole("button", { name: /Any date/ }),
    ).toBeTruthy();
  });

  it("draws the collapse button as an svg chevron, not a text glyph", async () => {
    mount(snap(boardRows()));
    await fireEvent.click(
      await screen.findByRole("button", { name: /Expand Closed/ }),
    );
    const fold = screen.getByRole("button", { name: "Collapse Closed" });
    expect(fold.querySelector("svg")).not.toBeNull();
    expect(fold.textContent?.trim()).toBe("");
    expect(fold.textContent).not.toContain("⟨");
  });

  it("shows the tracker name linking to the sheet", async () => {
    mount(snap(boardRows()));
    const a = await screen.findByRole("link", { name: /My jobs/ });
    expect(a.getAttribute("href")).toBe(
      "https://docs.google.com/spreadsheets/d/s1/edit",
    );
  });

  it("keeps the last column collapsed, expands it and remembers the choice", async () => {
    mount(snap(boardRows()));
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
      mount(snap(boardRows()));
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
      mount(snap(boardRows()));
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
    mount(snap(boardRows()));
    await screen.findByRole("button", { name: "Collapse Closed" });
  });

  it("the search field hints at what it searches", async () => {
    mount(snap(boardRows()));
    await screen.findByText("4 jobs · 14:05");
    expect(
      (screen.getByLabelText("Search jobs") as HTMLInputElement).placeholder,
    ).toBe("Search company, title, link, notes");
  });

  it("filters by search, Clear resets search and date", async () => {
    mount(snap(boardRows()));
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

  it("says No jobs in an empty unfiltered column", async () => {
    mount(snap([row("Acme", ["Saved"], 2)]));
    await screen.findByText("1 job · 14:05");
    expect(within(column("Applied")).getByText("No jobs")).toBeTruthy();
  });

  it("date popover lists the choices and the stale option with its exact count", async () => {
    const stale = (n: number) =>
      row(`Stale ${n}`, ["Applied"], 10 + n, { updatedOn: "2026-10-01" });
    mount(snap([...boardRows(), stale(1), stale(2)]));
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
    mount(snap(boardRows()));
    await fireEvent.click(
      await screen.findByRole("button", { name: /Any date/ }),
    );
    await fireEvent.click(screen.getByRole("button", { name: "Added on" }));
    expect(screen.queryByRole("button", { name: /stale/ })).toBeNull();
  });

  it("shows notices by priority with their action", async () => {
    mount(
      snap(boardRows(), {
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
    mount(snap(boardRows(), { pendingWrites: 2, waitingWrites: 2 }));
    await screen.findByText(/2 changes waiting to be saved/);
    const notice = document.querySelector(".notice") as HTMLElement;
    expect(within(notice).queryByRole("button")).toBeNull();
  });

  it("hides Add job on a view-only tracker", async () => {
    mount(snap(boardRows(), { readOnly: true }));
    await screen.findByText(/is view-only/);
    expect(screen.queryByRole("button", { name: "Add job" })).toBeNull();
  });

  it("shows Add job otherwise", async () => {
    mount(snap(boardRows()));
    expect(await screen.findByRole("button", { name: "Add job" })).toBeTruthy();
  });

  it("card shows Waiting to save, and fades a saving write", async () => {
    mount(
      snap(boardRows(), {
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
    mount(snap(boardRows()));
    await screen.findByText("Old Co");
    expect(within(column("Applied")).getAllByText("Whole company").length).toBe(
      2,
    );
    expect(within(column("Applied")).getByText("⚠ 47d")).toBeTruthy();
  });

  it("clicking a card selects it", async () => {
    mount(snap(boardRows()));
    const body = await screen.findByRole("button", { name: /Acme/ });
    await fireEvent.click(body);
    await waitFor(() =>
      expect(
        screen.getByText("Acme").closest("article")?.classList.contains("sel"),
      ).toBe(true),
    );
  });

  it("toasts are the polite live region", async () => {
    mount(snap(boardRows()));
    await screen.findByText("4 jobs · 14:05");
    const live = document.querySelector("[aria-live='polite']");
    expect(live).not.toBeNull();
    expect(live?.getAttribute("role")).toBe("status");
  });

  it("keeps the card menu button on a view-only tracker", async () => {
    mount(snap(boardRows(), { readOnly: true }));
    await screen.findByText("Acme");
    expect(screen.getAllByRole("button", { name: "Card menu" }).length).toBe(3);
  });

  it("gives every icon button a tooltip", async () => {
    mount(snap(boardRows()));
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
    mount(snap(boardRows()));
    await screen.findByText("Acme");
    const refresh = screen.getByRole("button", { name: "Refresh" });
    expect(refresh.getAttribute("data-tip")).toBe("Reload from sheet");
    expect(refresh.hasAttribute("title")).toBe(false);
    const settings = screen.getByRole("button", { name: "Settings" });
    expect(settings.getAttribute("data-tip")).toBe("Settings");
    expect(settings.hasAttribute("title")).toBe(false);
  });

  it("on the Excel file Refresh says the copy comes from the file (PRD §8.2)", async () => {
    mount(
      snap(boardRows(), {
        backend: "excel-file",
        source: { name: "Jobs.xlsx", id: "f1" },
      }),
    );
    await screen.findByText("Acme");
    expect(
      screen.getByRole("button", { name: "Refresh" }).getAttribute("data-tip"),
    ).toBe("Reload from file");
  });

  it("draws Refresh and Settings as 22px SVG icons", async () => {
    mount(snap(boardRows()));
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
    mount(snap(boardRows()));
    const body = (await screen.findByText("Acme")).closest(
      "button",
    ) as HTMLElement;
    expect(body.hasAttribute("aria-label")).toBe(false);
    expect(body.textContent).toContain("1d");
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

  it("on the Excel file the duplicate tip speaks of the card and the file", async () => {
    const dup = (n: number) =>
      row("Acme", ["Saved"], n, {
        ref: { key: rowKey("Acme", "Engineer"), rowNumber: n },
        title: "Engineer",
        updatedOn: "2026-12-16",
      });
    mount(
      snap([dup(2), dup(3)], {
        mainTabId: 7,
        backend: "excel-file",
        source: { name: "Jobs.xlsx", id: "f1" },
      }),
    );
    const [note] = await screen.findAllByText("Duplicate row");
    expect(note?.getAttribute("title")).toBe(
      "Two rows share this company and title. Edit one of them here or in the file.",
    );
  });
});
