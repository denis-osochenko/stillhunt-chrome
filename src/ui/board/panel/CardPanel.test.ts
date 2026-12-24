// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  ACME,
  mountPanel,
  NOW,
  openAcme,
  PANEL_PEN,
  panelDateInput,
  panelDated,
  panelDialog,
  panelField,
  panelRow,
  stubWidth,
  tabSnap,
} from "@@/test/helpers/board";
import { must } from "@@/test/helpers/must";
import { rowKey } from "@/tracker/keys";

const datesText = () =>
  must(document.querySelector(".dates"))
    .textContent?.replace(/\s+/g, " ")
    .trim();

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

describe("Card panel", () => {
  it("shows the card's fields, column name and sheet link", async () => {
    mountPanel(tabSnap([ACME()]));
    await openAcme();
    expect(panelField("Company").value).toBe("Acme");
    expect(panelField("Title").value).toBe("Engineer");
    expect(panelField("Link").value).toBe("https://acme.test/job");
    expect(panelField("Salary").value).toBe("100k");
    expect(panelField("Notes").value).toBe("hello");
    expect(screen.getByText("· your column")).toBeTruthy();
    expect(panelField(/^Source/).value).toBe("Referral");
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
      mountPanel(tabSnap([ACME(), panelRow("Globex", ["Saved"], 3)]));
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
    mountPanel(tabSnap([ACME()]));
    await openAcme();
    const open = screen.getByRole("link", { name: "Open ↗" });
    expect(open.parentElement).toBe(panelField("Link").parentElement);
    expect(open.parentElement?.classList.contains("fade")).toBe(true);
  });

  it("shows a custom label in the Status field, listed and coloured as In progress", async () => {
    mountPanel(
      tabSnap([
        panelRow("Acme", ["Contacted by Recruiter", "PO Interview"], 2),
      ]),
    );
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
    const t = mountPanel(tabSnap([ACME()]));
    await openAcme();
    await fireEvent.blur(panelField("Salary"));
    expect(t.calls("tracker.updateCells")).toHaveLength(0);

    await fireEvent.input(panelField("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(panelField("Salary"));
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(1));
    expect(t.calls("tracker.updateCells")[0]).toMatchObject({
      changes: { Salary: "120k" },
      expected: { Salary: "100k" },
    });

    await fireEvent.input(panelField("Title"), { target: { value: "Staff" } });
    await fireEvent.keyDown(panelField("Title"), { key: "Enter" });
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(2));
    expect(t.calls("tracker.updateCells")[1]).toMatchObject({
      changes: { Title: "Staff" },
    });
  });

  it("does not save an empty Company", async () => {
    const t = mountPanel(tabSnap([ACME()]));
    await openAcme();
    expect(screen.queryByText("Required")).toBeNull();
    await fireEvent.input(panelField("Company"), { target: { value: "  " } });
    expect(screen.getByText("Required")).toBeTruthy();
    await fireEvent.blur(panelField("Company"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Company is required.",
    );
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("shows the duplicate notice and saves nothing", async () => {
    const t = mountPanel(
      tabSnap([
        ACME(),
        panelRow("Globex", ["Saved"], 3, { title: "Engineer" }),
      ]),
    );
    await openAcme();
    await fireEvent.input(panelField("Company"), {
      target: { value: "Globex" },
    });
    await fireEvent.blur(panelField("Company"));
    const alert = (await screen.findByRole("alert")).textContent;
    expect(alert).toContain("Already in your tracker");
    expect(alert).toContain("Another job already has this company and title.");
    expect(alert).not.toContain("Change the company or title");
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("shows formula and typed cells read-only, each with its note", async () => {
    mountPanel(
      tabSnap([
        {
          ...ACME(),
          extra: { Source: "Referral", Rating: "4.5", Bonus: "" },
          formulas: ["Company", "Salary"],
          typed: ["Rating", "Bonus"],
        },
      ]),
    );
    await openAcme();
    // Company and Salary: formulas.
    expect(screen.getAllByText("Formula in the sheet")).toHaveLength(2);
    expect(screen.queryByRole("textbox", { name: "Company" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Salary" })).toBeNull();
    expect(screen.getByText("100k")).toBeTruthy();
    // Rating (4.5) and Bonus (empty): typed in the sheet.
    expect(screen.getAllByText("Number or date in the sheet")).toHaveLength(2);
    expect(screen.queryByRole("textbox", { name: /Rating/ })).toBeNull();
    expect(screen.queryByRole("textbox", { name: /Bonus/ })).toBeNull();
    expect(screen.getByText("4.5")).toBeTruthy();
    expect(panelField(/Source/)).toBeTruthy();
  });

  it("a cell that is a formula and typed shows the formula note only", async () => {
    mountPanel(
      tabSnap([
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

  it("on the Excel file the notes say file and no row link shows (PRD §8.1, §8.2)", async () => {
    mountPanel(
      tabSnap(
        [
          {
            ...ACME(),
            extra: { Source: "Referral", Rating: "4.5" },
            formulas: ["Salary"],
            typed: ["Rating"],
          },
        ],
        { backend: "excel-file", source: { name: "Jobs.xlsx", id: "f1" } },
      ),
    );
    await openAcme();
    expect(
      screen.getByText(
        "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
      ),
    ).toBeTruthy();
    expect(screen.queryByText("Formula in the sheet")).toBeNull();
    expect(screen.getByText("Number or date in the file")).toBeTruthy();
    expect(screen.queryByText("Number or date in the sheet")).toBeNull();
    expect(
      screen.queryByRole("link", { name: "Open row in sheet ↗" }),
    ).toBeNull();
  });

  it("on the Excel file a conflict says the file changed (PRD §8.2)", async () => {
    mountPanel(
      tabSnap([ACME()], {
        backend: "excel-file",
        source: { name: "Jobs.xlsx", id: "f1" },
      }),
      {
        "tracker.updateCells": () => ({
          status: "failed",
          error: { code: "Conflict", message: "x", current: { Salary: "90k" } },
        }),
      },
    );
    await openAcme();
    await fireEvent.input(panelField("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(panelField("Salary"));
    expect(await screen.findByText("Changed in the file.")).toBeTruthy();
    expect(screen.queryByText("Changed in the sheet.")).toBeNull();
  });

  it("shows a conflict with the sheet's value and Use my text", async () => {
    let n = 0;
    const t = mountPanel(tabSnap([ACME()]), {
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
    await fireEvent.input(panelField("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(panelField("Salary"));
    expect(await screen.findByText("Changed in the sheet.")).toBeTruthy();
    expect(panelField("Salary").value).toBe("90k");
    expect(screen.getByText("120k")).toBeTruthy();

    await fireEvent.click(screen.getByRole("button", { name: "Use my text" }));
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(2));
    expect(t.calls("tracker.updateCells")[1]).toMatchObject({
      changes: { Salary: "120k" },
      expected: { Salary: "90k" },
    });
    await waitFor(() => expect(panelField("Salary").value).toBe("120k"));
  });

  it("Use my text keeps what was typed while the conflicting save was in flight", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let n = 0;
    const t = mountPanel(tabSnap([ACME()]), {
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
    await fireEvent.input(panelField("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(panelField("Salary"));
    await fireEvent.input(panelField("Salary"), {
      target: { value: "120k+bonus" },
    });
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
    const t = mountPanel(tabSnap([ACME()]));
    await openAcme();
    const select = screen.getByLabelText("Status") as HTMLSelectElement;
    await fireEvent.change(select, { target: { value: "Applied" } });
    await waitFor(() => expect(t.calls("tracker.setStatus")).toHaveLength(1));
    expect(t.calls("tracker.setStatus")[0]).toMatchObject({ label: "Applied" });
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("lists the status history only with more than one label", async () => {
    mountPanel(
      tabSnap([
        ACME(),
        panelRow("Globex", ["Saved", "Applied", "Phone screen"], 3),
      ]),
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
    expect(document.querySelectorAll(".history .sh-dot")).toHaveLength(3);
  });

  it("footer shows Saved, Saving… and the reason a change failed", async () => {
    let release: (v: unknown) => void = () => {};
    const t = mountPanel(tabSnap([ACME()]), {
      "tracker.updateCells": () => new Promise((r) => (release = r)),
    });
    await openAcme();
    const footer = () =>
      must(document.querySelector("footer"))
        .textContent?.replace(/\u00a0/g, " ")
        .trim();
    expect(footer()).toBe("✓ Saved");
    await fireEvent.input(panelField("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(panelField("Salary"));
    await waitFor(() => expect(screen.getByText("Saving…")).toBeTruthy());
    release({ status: "failed", error: { code: "Offline", message: "x" } });
    await waitFor(() => expect(footer()).toContain("Can't reach Google"));
    expect(t.calls("tracker.updateCells")).toHaveLength(1);
    expect(panelField("Salary").value).toBe("120k");
  });

  it("a re-read updates idle fields only", async () => {
    const t = mountPanel(tabSnap([ACME()]));
    await openAcme();
    await fireEvent.focus(panelField("Notes"));
    await fireEvent.input(panelField("Notes"), { target: { value: "typing" } });
    t.set(tabSnap([{ ...ACME(), notes: "from sheet", salary: "200k" }]));
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(panelField("Salary").value).toBe("200k"));
    expect(panelField("Notes").value).toBe("typing");
  });

  it("panel of a vanished row says so and closes", async () => {
    const t = mountPanel(tabSnap([ACME(), panelRow("Globex", ["Saved"], 3)]));
    await openAcme();
    t.set(tabSnap([panelRow("Globex", ["Saved"], 2)]));
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    expect(
      await screen.findByText("This job is no longer in the tracker."),
    ).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(panelDialog()).toBeNull();
  });

  it("oversized value keeps the text and shows the reason", async () => {
    const t = mountPanel(tabSnap([ACME()]));
    await openAcme();
    const big = "x".repeat(5001);
    await fireEvent.input(panelField("Notes"), { target: { value: big } });
    await fireEvent.blur(panelField("Notes"));
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Too long: 5000 characters at most.",
    );
    expect(panelField("Notes").value).toBe(big);
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("ties the error and conflict blocks to the control and marks required fields", async () => {
    mountPanel(
      tabSnap([
        ACME(),
        panelRow("Globex", ["Saved"], 3, { title: "Engineer" }),
      ]),
    );
    await openAcme();
    expect(panelField("Notes").getAttribute("aria-describedby")).toBeNull();
    expect(panelField("Company").getAttribute("aria-required")).toBe("true");
    expect(panelField("Notes").getAttribute("aria-required")).toBe("false");

    await fireEvent.input(panelField("Notes"), {
      target: { value: "x".repeat(5001) },
    });
    await fireEvent.blur(panelField("Notes"));
    const err = await screen.findByRole("alert");
    expect(panelField("Notes").getAttribute("aria-describedby")).toBe(err.id);

    await fireEvent.input(panelField("Company"), {
      target: { value: "Globex" },
    });
    await fireEvent.blur(panelField("Company"));
    await waitFor(() =>
      expect(panelField("Company").getAttribute("aria-describedby")).toMatch(
        /-error$/,
      ),
    );
    const id = panelField("Company").getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(id)?.textContent).toContain(
      "Another job already has this company and title.",
    );
  });

  it("names the conflict block in aria-describedby", async () => {
    mountPanel(tabSnap([ACME()]), {
      "tracker.updateCells": () => ({
        status: "failed",
        error: { code: "Conflict", message: "x", current: { Salary: "90k" } },
      }),
    });
    await openAcme();
    await fireEvent.input(panelField("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(panelField("Salary"));
    const note = await screen.findByText("Changed in the sheet.");
    const id = panelField("Salary").getAttribute("aria-describedby") ?? "";
    expect(id).toMatch(/-conflict$/);
    expect(document.getElementById(id)?.contains(note)).toBe(true);
  });

  it("the pencil shows only when Updated on can be written", async () => {
    mountPanel(tabSnap([ACME()]));
    await openAcme();
    expect(screen.queryByRole("button", { name: PANEL_PEN })).toBeNull();
    cleanup();
    mountPanel(panelDated([ACME()], { readOnly: true }));
    await openAcme();
    expect(screen.queryByRole("button", { name: PANEL_PEN })).toBeNull();
    cleanup();
    mountPanel(panelDated([{ ...ACME(), formulas: ["Updated on"] }]));
    await openAcme();
    expect(screen.queryByRole("button", { name: PANEL_PEN })).toBeNull();
    cleanup();
    mountPanel(panelDated([ACME()]));
    await openAcme();
    expect(screen.getByRole("button", { name: PANEL_PEN })).toBeTruthy();
  });

  it("a date picked in the calendar saves Updated on at once", async () => {
    const t = mountPanel(panelDated([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: PANEL_PEN }));
    const input = panelDateInput();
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
      screen.getByRole("button", { name: PANEL_PEN }),
    );
  });

  it("a typed date waits for Enter", async () => {
    const t = mountPanel(panelDated([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: PANEL_PEN }));
    await fireEvent.keyDown(panelDateInput(), { key: "1" });
    await fireEvent.change(panelDateInput(), {
      target: { value: "2026-12-01" },
    });
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
    await fireEvent.keyDown(panelDateInput(), { key: "Enter" });
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(1));
    expect(t.calls("tracker.updateCells")[0]).toMatchObject({
      changes: { "Updated on": "2026-12-01" },
    });
  });

  it("Esc in the date field cancels and keeps the panel open; a future or unchanged date saves nothing", async () => {
    const t = mountPanel(panelDated([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: PANEL_PEN }));
    await fireEvent.input(panelDateInput(), {
      target: { value: "2026-12-01" },
    });
    await fireEvent.keyDown(panelDateInput(), { key: "Escape" });
    expect(screen.queryByLabelText("Updated")).toBeNull();
    expect(panelDialog()).not.toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: PANEL_PEN }));
    await fireEvent.change(panelDateInput(), {
      target: { value: "2026-12-25" },
    });
    await fireEvent.click(screen.getByRole("button", { name: PANEL_PEN }));
    await fireEvent.change(panelDateInput(), {
      target: { value: "2026-12-16" },
    });
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("view-only shows plain text, no inputs", async () => {
    mountPanel(tabSnap([ACME()], { readOnly: true }));
    await openAcme();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("combobox")).toBeNull();
    expect(screen.getByText("Acme", { selector: ".plain" })).toBeTruthy();
    expect(screen.getByText("hello")).toBeTruthy();
  });

  it("traps focus, Esc closes and returns focus to the card", async () => {
    mountPanel(tabSnap([ACME()]));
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
    expect(panelDialog()).toBeNull();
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
    mountPanel(tabSnap([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(panelDialog()).toBeNull();
  });

  it("a re-read while a field is focused but untouched takes the new value and saves nothing", async () => {
    const t = mountPanel(tabSnap([ACME()]));
    await openAcme();
    panelField("Notes").focus();
    t.set(tabSnap([{ ...ACME(), notes: "from sheet" }]));
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(panelField("Notes").value).toBe("from sheet"));
    await fireEvent.blur(panelField("Notes"));
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("typed text over a sheet edit is sent against the old value and conflicts", async () => {
    const t = mountPanel(tabSnap([ACME()]), {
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
    panelField("Notes").focus();
    await fireEvent.input(panelField("Notes"), { target: { value: "mine" } });
    t.set(tabSnap([{ ...ACME(), notes: "from sheet" }]));
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await waitFor(() => expect(t.calls("tracker.refresh").length).toBe(1));
    expect(panelField("Notes").value).toBe("mine");
    await fireEvent.blur(panelField("Notes"));
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(1));
    expect(t.calls("tracker.updateCells")[0]).toMatchObject({
      changes: { Notes: "mine" },
      expected: { Notes: "hello" },
    });
    expect(await screen.findByText("Changed in the sheet.")).toBeTruthy();
    expect(panelField("Notes").value).toBe("from sheet");
    expect(screen.getByRole("button", { name: "Use my text" })).toBeTruthy();
  });

  it("Esc saves an unsaved edit before closing", async () => {
    const t = mountPanel(tabSnap([ACME()]));
    await openAcme();
    panelField("Salary").focus();
    await fireEvent.input(panelField("Salary"), { target: { value: "120k" } });
    await fireEvent.keyDown(panelField("Salary"), { key: "Escape" });
    expect(panelDialog()).toBeNull();
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(1));
    expect(t.calls("tracker.updateCells")[0]).toMatchObject({
      changes: { Salary: "120k" },
    });
  });

  it("a Title that makes a duplicate shows the popup's notice and saves nothing", async () => {
    const t = mountPanel(
      tabSnap([ACME(), panelRow("Acme", ["Saved"], 3, { title: "Staff" })]),
    );
    await openAcme();
    await fireEvent.input(panelField("Title"), { target: { value: "Staff" } });
    await fireEvent.blur(panelField("Title"));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Already in your tracker");
    expect(alert.textContent).toContain(
      "Another job already has this company and title.",
    );
    expect(t.calls("tracker.updateCells")).toHaveLength(0);
  });

  it("returns focus to what opened the panel, e.g. the card's ⋮ button", async () => {
    mountPanel(tabSnap([ACME()]));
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
    const t = mountPanel(tabSnap([ACME(), panelRow("Globex", ["Saved"], 3)]));
    const card = must((await screen.findByText("Acme")).closest("button"));
    card.focus();
    await fireEvent.click(card);
    await screen.findByRole("dialog", { name: "Job details" });
    t.set(tabSnap([panelRow("Globex", ["Saved"], 2)]));
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await fireEvent.click(await screen.findByRole("button", { name: "Close" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(
        document.querySelector("main[aria-label='Board']"),
      ),
    );
  });

  it("Esc closes the panel with focus on the board, not with a menu open", async () => {
    mountPanel(tabSnap([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: "Card menu" }));
    const menu = await screen.findByRole("menu");
    await fireEvent.keyDown(menu, { key: "Escape" });
    expect(panelDialog()).not.toBeNull();
    await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    await fireEvent.keyDown(document.body, { key: "Escape" });
    expect(panelDialog()).toBeNull();
  });
  it("Esc with the date filter open closes only the filter; a second Esc closes the panel", async () => {
    mountPanel(tabSnap([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: /Any date/ }));
    await screen.findByRole("dialog", { name: /date/i });
    await fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() =>
      expect(screen.queryByRole("dialog", { name: /date/i })).toBeNull(),
    );
    expect(panelDialog()).not.toBeNull();
    await fireEvent.keyDown(document.body, { key: "Escape" });
    expect(panelDialog()).toBeNull();
  });

  it("Esc in the add dialog closes only the dialog; a second Esc closes the panel", async () => {
    mountPanel(tabSnap([ACME()]));
    await openAcme();
    await fireEvent.click(screen.getByRole("button", { name: "Add job" }));
    const add = must(
      document.querySelector<HTMLDialogElement>("dialog.add-dialog"),
    );
    await waitFor(() => expect(add.open).toBe(true));
    await fireEvent.keyDown(add, { key: "Escape" });
    await waitFor(() => expect(add.open).toBe(false));
    expect(panelDialog()).not.toBeNull();
    await fireEvent.keyDown(document.body, { key: "Escape" });
    expect(panelDialog()).toBeNull();
  });

  it("Esc with the status filter open closes only the filter; a second Esc closes the panel", async () => {
    mountPanel(tabSnap([ACME()]));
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
    expect(panelDialog()).not.toBeNull();
    await fireEvent.keyDown(document.body, { key: "Escape" });
    expect(panelDialog()).toBeNull();
  });

  it("Open details in the real card menu opens the panel; closing returns focus to ⋮", async () => {
    mountPanel(tabSnap([ACME()]));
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
});
