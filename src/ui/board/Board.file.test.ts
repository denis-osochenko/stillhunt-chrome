// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  mountPanel,
  NOW,
  openAcme,
  panelField,
  panelRow,
  snap,
  stubWidth,
  type PanelHandlers,
} from "@@/test/helpers/board";
import { must } from "@@/test/helpers/must";
import { EXCEL, fakeFiles, renderSection } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";
import Board from "./Board.svelte";

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  stubWidth(1280);
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const rows = () => [
  panelRow("Acme", ["Saved"], 2, { title: "Engineer", formulas: ["Salary"] }),
  panelRow("Globex", ["Applied"], 3),
];
const excel = (over: Partial<TrackerSnapshot> = {}) =>
  snap(rows(), { ...EXCEL, ...over });
const sheets = () => snap(rows(), { mainTabId: 7 });
const broken = (code = "FileBusy", over: Partial<TrackerSnapshot> = {}) =>
  excel({
    readOnly: true,
    error: { code: code as never, message: "another program is using it" },
    ...over,
  });

function board(s: TrackerSnapshot, granted = true) {
  let current = s;
  const rpc = vi.fn<(method: string) => Promise<TrackerSnapshot>>(
    async () => current,
  );
  const files = fakeFiles({ request: vi.fn(async () => granted) });
  const onSetUpAgain = vi.fn();
  renderSection(
    Board as never,
    { onSetUpAgain },
    {
      rpc: rpc as never,
      files,
      snapshots: { read: async () => current, subscribe: () => () => {} },
    },
  );
  return {
    rpc,
    files,
    onSetUpAgain,
    set: (next: TrackerSnapshot) => (current = next),
    methods: () => rpc.mock.calls.map((c) => c[0]),
  };
}

const button = (name: string | RegExp) =>
  screen.queryByRole("button", { name });
const text = () => document.body.textContent?.replace(/\s+/g, " ") ?? "";

describe("Board with a file that cannot be used", () => {
  it("shows the reason with Set up again, hides writes and no view-only notice", async () => {
    const t = board(broken());
    await until(() =>
      expect(text()).toContain(
        "Can't use “Jobs 2026.xlsx”: another program is using it. Showing the copy from 14:05.",
      ),
    );
    expect(text()).not.toContain("view-only");
    expect(button("Add job")).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(t.onSetUpAgain).toHaveBeenCalled();
  });

  it("without access: Allow asks, then refreshes and the board is editable", async () => {
    const t = board(broken("FileAccess"));
    await until(() =>
      expect(text()).toContain(
        "Allow access to “Jobs 2026.xlsx” to see the latest copy and make changes.",
      ),
    );
    t.set(excel({ loadedAt: NOW + 1 }));
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(t.files.request).toHaveBeenCalledWith("f1");
    await until(() => expect(button("Add job")).not.toBeNull());
    expect(t.methods()).toContain("tracker.refresh");
    expect(button("Allow")).toBeNull();
  });

  it("without access, refused: nothing is read again", async () => {
    const t = board(broken("FileAccess"), false);
    await until(() => expect(button("Allow")).not.toBeNull());
    await fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    await until(() => expect(text()).toContain("Allow on every visit"));
    expect(t.methods()).not.toContain("tracker.refresh");
  });

  it("access lost while the Add dialog is open: adding asks for it again", async () => {
    const files = fakeFiles({ request: vi.fn(async () => true) });
    const t = mountPanel(excel(), {}, files);
    await until(() => expect(button("Add job")).not.toBeNull());
    await fireEvent.click(screen.getByRole("button", { name: "Add job" }));
    await until(() => expect(screen.getByLabelText(/^Company/)).toBeTruthy());
    await fireEvent.input(screen.getByLabelText(/^Company/), {
      target: { value: "Newco" },
    });
    t.push(broken("FileAccess"));
    t.set(excel({ loadedAt: NOW + 1 }));
    await fireEvent.click(screen.getByRole("button", { name: /Add to/ }));
    expect(files.request).toHaveBeenCalledWith("f1");
    await until(() => expect(t.calls("tracker.insertRow")).toHaveLength(1));
    expect(t.calls("tracker.refresh")).toHaveLength(1);
  });

  it("Refresh after the problem is gone makes it editable again", async () => {
    const t = board(broken());
    await until(() => expect(button("Set up again")).not.toBeNull());
    t.set(excel({ loadedAt: NOW + 1 }));
    await fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
    await until(() => expect(button("Add job")).not.toBeNull());
    expect(button("Set up again")).toBeNull();
  });

  it("with no copy yet: the notice and no loading outlines", async () => {
    board(broken("FileAccess", { schema: null, loadedAt: null, rows: [] }));
    await until(() => expect(button("Allow")).not.toBeNull());
    expect(document.querySelector(".outline")).toBeNull();
  });
});

describe.each([
  {
    kind: "Excel",
    s: () => excel(),
    reload: "Reload from file",
    dup: "Two rows share this company and title. Edit one of them here or in the file.",
    formula:
      "Formula in the file. Updates when the file is opened in Excel or Google Sheets.",
    hint: "Change the company or title to add a different role. To update this one, close this and open its card.",
    link: false,
    moved: "Globex changed in the file. Showing its current status.",
  },
  {
    kind: "Google Sheets",
    s: () => sheets(),
    reload: "Reload from sheet",
    dup: "Two rows share this company and title. Edit one of them in the sheet.",
    formula: "Formula in the sheet",
    hint: "Change the company or title to add a different role. To update this one, edit its row in the sheet.",
    link: true,
    moved: "Globex changed in the sheet. Showing its current status.",
  },
])("Board wording and links: $kind", (c) => {
  it("header name, refresh tooltip, duplicate tooltip", async () => {
    board({
      ...c.s(),
      rows: [...rows(), panelRow("Acme", ["Saved"], 4, { title: "Engineer" })],
    });
    await until(() => expect(screen.getAllByText("Acme")).not.toHaveLength(0));
    const name = c.link ? "My jobs ↗" : "Jobs 2026.xlsx";
    expect(!!screen.queryByRole("link", { name })).toBe(c.link);
    if (!c.link)
      expect(screen.getByTitle("Jobs 2026.xlsx").textContent).toContain(name);
    expect(
      screen.getByRole("button", { name: "Refresh" }).getAttribute("data-tip"),
    ).toBe(c.reload);
    expect(document.querySelector(`[title="${c.dup}"]`)).not.toBeNull();
  });

  it("card menu and panel open the sheet only for Google; formula note", async () => {
    mountPanel(c.s());
    await until(() => expect(screen.getByText("Acme")).toBeTruthy());
    await fireEvent.click(must(screen.getAllByLabelText("Card menu")[0]));
    expect(!!screen.queryByText("Open row in sheet ↗")).toBe(c.link);
    await openAcme();
    await until(() => expect(text()).toContain(c.formula));
    expect(!!screen.queryByRole("link", { name: /Open row/ })).toBe(c.link);
    expect(button("Close")).not.toBeNull();
  });

  it("the Add dialog's duplicate notice", async () => {
    board(c.s());
    await until(() => expect(button("Add job")).not.toBeNull());
    await fireEvent.click(screen.getByRole("button", { name: "Add job" }));
    await until(() => expect(screen.getByLabelText(/^Company/)).toBeTruthy());
    await fireEvent.input(screen.getByLabelText(/^Company/), {
      target: { value: "Globex" },
    });
    await until(() => expect(text()).toContain(c.hint));
    expect(!!button("Open sheet")).toBe(c.link);
  });

  it("a move that meets a conflict", async () => {
    const t = mountPanel(c.s(), {
      "tracker.setStatus": () => ({
        status: "failed",
        error: { code: "Conflict", message: "x" },
      }),
    });
    await until(() => expect(screen.getByText("Globex")).toBeTruthy());
    await fireEvent.click(must(screen.getAllByLabelText("Card menu")[1]));
    await fireEvent.click(screen.getByRole("menuitem", { name: /^Saved/ }));
    await until(() => expect(text()).toContain(c.moved));
    expect(t.calls("tracker.load")).toHaveLength(2);
  });
});

describe("a save that fails for the file keeps its reason", () => {
  const failed: PanelHandlers = {
    "tracker.setStatus": () => ({
      status: "failed",
      error: { code: "FileBusy", message: "another program is using it" },
    }),
    "tracker.updateCells": () => ({
      status: "failed",
      error: { code: "FileBusy", message: "another program is using it" },
    }),
  };
  const reason = "Can't use the file: another program is using it.";

  it("a move: the reason, and no read after it", async () => {
    const t = mountPanel(excel(), failed);
    await until(() => expect(screen.getByText("Globex")).toBeTruthy());
    await fireEvent.click(must(screen.getAllByLabelText("Card menu")[1]));
    await fireEvent.click(screen.getByRole("menuitem", { name: /^Saved/ }));
    await until(() => expect(text()).toContain(reason));
    expect(t.calls("tracker.load")).toHaveLength(1);
  });

  it("a panel edit: the reason, and no read after it", async () => {
    const t = mountPanel(excel(), failed);
    await openAcme();
    await fireEvent.input(panelField("Company"), {
      target: { value: "Acme Inc" },
    });
    await fireEvent.blur(panelField("Company"));
    await until(() => expect(text()).toContain(reason));
    expect(t.calls("tracker.load")).toHaveLength(1);
  });

  /** The save fails and makes the tracker read-only; later the file can be used again. */
  async function typedNotes() {
    const t = mountPanel(excel(), failed);
    await openAcme();
    await fireEvent.input(panelField("Notes"), {
      target: { value: "My text" },
    });
    t.push(broken());
    await fireEvent.blur(panelField("Notes"));
    await until(() => expect(text()).toContain(reason));
    await until(() => expect(screen.queryByLabelText("Notes")).toBeNull());
    return t;
  }

  it("typed text stays on screen while the tracker is read-only", async () => {
    await typedNotes();
    expect(text()).toContain("My text");
  });

  it("typed text is saved once the tracker can be changed again", async () => {
    const t = await typedNotes();
    expect(t.calls("tracker.updateCells")).toHaveLength(1);
    t.push(excel());
    await until(() => expect(t.calls("tracker.updateCells")).toHaveLength(2));
    expect(t.calls("tracker.updateCells")[1]).toMatchObject({
      changes: { Notes: "My text" },
      expected: { Notes: "" },
    });
  });

  it("a Company that cannot be saved while the user is in Title: both texts stay and are saved later", async () => {
    let fail = (): void => {};
    let calls = 0;
    const busy = await failed["tracker.updateCells"]?.(undefined as never);
    const t = mountPanel(excel(), {
      "tracker.updateCells": () => {
        calls++;
        if (calls === 1) return new Promise((r) => (fail = () => r(busy)));
        if (calls === 2) return busy;
        // The file holds what each save that works wrote.
        t.set({
          ...excel(),
          rows: [
            panelRow("Acme Inc", ["Saved"], 2, {
              title: calls === 3 ? "Engineer" : "Lead",
            }),
            panelRow("Globex", ["Applied"], 3),
          ],
        });
        return { status: "done", result: {} };
      },
    });
    await openAcme();
    await fireEvent.input(panelField("Company"), {
      target: { value: "Acme Inc" },
    });
    await fireEvent.blur(panelField("Company"));
    await until(() => expect(calls).toBe(1));
    const title = panelField("Title");
    title.focus();
    await fireEvent.input(title, { target: { value: "Lead" } });
    // The input goes when the tracker becomes read-only, and leaving it asks for a save.
    title.blur();
    t.push(broken());
    fail();
    await until(() => expect(text()).toContain(reason));
    await until(() => expect(calls).toBe(2));
    expect(text()).not.toContain("no longer in the tracker");
    expect(text()).toContain("Acme Inc");
    expect(text()).toContain("Lead");
    t.push(excel());
    await until(() => expect(calls).toBe(4));
    expect(t.calls("tracker.updateCells").slice(2)).toMatchObject([
      { changes: { Company: "Acme Inc" }, expected: { Company: "Acme" } },
      { changes: { Title: "Lead" }, expected: { Title: "Engineer" } },
    ]);
    expect(text()).not.toContain("no longer in the tracker");
  });
});
