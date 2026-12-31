// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { row, snap } from "@@/test/helpers/board";
import { renderSection } from "@@/test/helpers/services";
import {
  addStatus,
  openStatus,
  statusOption,
  statusShown,
} from "@@/test/helpers/picker";
import { until } from "@@/test/helpers/until";
import { must } from "@@/test/helpers/must";
import { STORAGE_KEYS } from "@/platform/storage";
import type {
  PendingWrite,
  TrackerSnapshot,
} from "@/service/contract/snapshot";
import { rowKey } from "@/tracker/keys";
import type { LabelDef, TrackerRow } from "@/tracker/types";
import { wordsFor } from "@/ui/storage/words";
import AddDialog from "./AddDialog.svelte";
import Board from "./Board.svelte";

const addRow = (company: string, n: number) => row(company, ["Applied"], n);

const addSnap = (rows: TrackerRow[]) => snap(rows, { loadedAt: Date.now() });

type Out = { status: string; [k: string]: unknown };

function mountAdd(
  rows: TrackerRow[],
  insert: () => Out = () => ({
    status: "done",
    result: { key: rowKey("Newco", ""), rowNumber: 9 },
  }),
  extra: Partial<TrackerSnapshot> = {},
) {
  let current: TrackerSnapshot = { ...addSnap(rows), ...extra };
  const rpc = vi.fn(async (method: string) => {
    if (method === "tracker.insertRow") {
      const out = insert();
      if (out.status === "done")
        current = addSnap([...current.rows, addRow("Newco", 9)]);
      else if (out.status === "queued")
        current = {
          ...current,
          pending: [
            {
              id: "q1",
              type: "insertRow",
              key: rowKey("Newco", ""),
              fields: { company: "Newco", title: "" },
              attempts: 1,
            },
          ],
        };
      return out;
    }
    return current;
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
  return rpc;
}

const openDialog = async () => {
  const add = await screen.findByRole("button", { name: "Add job" });
  add.focus();
  await fireEvent.click(add);
  return { add, dialog: await screen.findByRole("dialog") };
};

beforeEach(async () => {
  await fakeBrowser.storage.local.clear();
  location.hash = "";
});
const realScroll = Element.prototype.scrollIntoView;
let scroll = vi.fn();
const scrolledKeys = () =>
  scroll.mock.contexts.map((el) => (el as Element).getAttribute("data-key"));
beforeEach(() => {
  scroll = vi.fn();
  Element.prototype.scrollIntoView = scroll;
});
afterEach(() => {
  Element.prototype.scrollIntoView = realScroll;
  cleanup();
  vi.restoreAllMocks();
});

describe("AddDialog", () => {
  it("opens modal with Link empty and Status at the default status", async () => {
    mountAdd([addRow("Acme", 2)]);
    const { dialog } = await openDialog();
    expect(dialog.hasAttribute("open")).toBe(true);
    const link = await within(dialog).findByLabelText("Link");
    expect((link as HTMLInputElement).value).toBe("");
    expect(within(dialog).getByLabelText("Status").textContent?.trim()).toBe(
      "Saved",
    );
    expect(within(dialog).getByText("Add a job to My jobs")).toBeTruthy();
  });

  it("keeps the draft on close and restores it", async () => {
    mountAdd([addRow("Acme", 2)]);
    const { dialog } = await openDialog();
    const company = await within(dialog).findByLabelText("Company");
    await fireEvent.input(company, { target: { value: "Initech" } });
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Close" }),
    );
    await waitFor(() => expect(dialog.hasAttribute("open")).toBe(false));
    await waitFor(async () => {
      const d = (await fakeBrowser.storage.local.get(STORAGE_KEYS.boardDraft))[
        STORAGE_KEYS.boardDraft
      ] as { company: string };
      expect(d.company).toBe("Initech");
    });
    await fireEvent.click(screen.getByRole("button", { name: "Add job" }));
    const again = await screen.findByLabelText("Company");
    expect((again as HTMLInputElement).value).toBe("Initech");
  });

  it("Esc closes and focus returns to the Add job button", async () => {
    mountAdd([addRow("Acme", 2)]);
    const { add, dialog } = await openDialog();
    await within(dialog).findByLabelText("Company");
    await fireEvent(dialog, new Event("cancel", { cancelable: true }));
    await waitFor(() => expect(dialog.hasAttribute("open")).toBe(false));
    expect(document.activeElement).toBe(add);
  });

  it("Clear drops the draft", async () => {
    mountAdd([addRow("Acme", 2)]);
    const { dialog } = await openDialog();
    const company = await within(dialog).findByLabelText("Company");
    await fireEvent.input(company, { target: { value: "Initech" } });
    await waitFor(async () =>
      expect(
        (await fakeBrowser.storage.local.get(STORAGE_KEYS.boardDraft))[
          STORAGE_KEYS.boardDraft
        ],
      ).toBeTruthy(),
    );
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Clear" }),
    );
    expect((company as HTMLInputElement).value).toBe("");
    await waitFor(async () =>
      expect(
        (await fakeBrowser.storage.local.get(STORAGE_KEYS.boardDraft))[
          STORAGE_KEYS.boardDraft
        ],
      ).toBeUndefined(),
    );
  });

  it("a saved add closes the dialog and highlights the new card for 2 s", async () => {
    const rpc = mountAdd([addRow("Acme", 2)]);
    const { dialog } = await openDialog();
    const company = await within(dialog).findByLabelText("Company");
    await fireEvent.input(company, { target: { value: "Newco" } });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Add to tracker" }),
    );
    try {
      await until(() => expect(dialog.hasAttribute("open")).toBe(false));
      expect(rpc).toHaveBeenCalledWith(
        "tracker.insertRow",
        expect.objectContaining({ company: "Newco", status: "Saved" }),
      );
      await until(() => {
        const card = document.querySelector(
          `[data-key="${rowKey("Newco", "")}"]`,
        );
        expect(card?.classList.contains("flash")).toBe(true);
      });
      expect(scrolledKeys()).toEqual([rowKey("Newco", "")]);
      await vi.advanceTimersByTimeAsync(2000);
      const card = document.querySelector(
        `[data-key="${rowKey("Newco", "")}"]`,
      );
      expect(card?.classList.contains("flash")).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a queued add closes the dialog, scrolls to and highlights its waiting card", async () => {
    mountAdd([addRow("Acme", 2)], () => ({
      status: "queued",
      id: "q1",
      error: { code: "Offline", message: "offline" },
    }));
    const { dialog } = await openDialog();
    const company = await within(dialog).findByLabelText("Company");
    await fireEvent.input(company, { target: { value: "Newco" } });
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Add to tracker" }),
    );
    await waitFor(() => expect(dialog.hasAttribute("open")).toBe(false));
    const key = rowKey("Newco", "");
    await waitFor(() => expect(scrolledKeys()).toEqual([key]));
    const card = document.querySelector(`[data-key="${key}"]`);
    expect(card?.classList.contains("flash")).toBe(true);
    expect(
      within(card as HTMLElement).getByText("Waiting to save"),
    ).toBeTruthy();
  });

  it("shows the duplicate notice and disables Add to tracker", async () => {
    mountAdd([addRow("Acme", 2)]);
    const { dialog } = await openDialog();
    const company = await within(dialog).findByLabelText("Company");
    await fireEvent.input(company, { target: { value: "Acme" } });
    expect(
      await within(dialog).findByText("Already in your tracker"),
    ).toBeTruthy();
    expect(
      (
        within(dialog).getByRole("button", {
          name: "Add to tracker",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    const open = vi.spyOn(window, "open").mockReturnValue(null);
    await fireEvent.click(
      within(dialog).getByRole("button", { name: "Open sheet" }),
    );
    expect(open).toHaveBeenCalledWith(
      "https://docs.google.com/spreadsheets/d/s1/edit",
      "_blank",
      "noreferrer",
    );
  });

  it("treats a job still waiting to be saved as already in the tracker", async () => {
    mountAdd([addRow("Initech", 1)], undefined, {
      pending: [
        {
          id: "q1",
          type: "insertRow",
          key: rowKey("Acme", "Engineer"),
          fields: { company: "Acme", title: "Engineer" },
          attempts: 1,
        },
      ],
    });
    const { dialog } = await openDialog();
    const company = await within(dialog).findByLabelText("Company");
    await fireEvent.input(company, { target: { value: "Acme" } });
    const title = await within(dialog).findByLabelText("Title");
    await fireEvent.input(title, { target: { value: "Engineer" } });
    expect(
      await within(dialog).findByText("Already in your tracker"),
    ).toBeTruthy();
    expect(
      (
        within(dialog).getByRole("button", {
          name: "Add to tracker",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
  });
});

describe("AddDialog, a new status", () => {
  const add = async (dialog: HTMLElement) => {
    const company = await within(dialog).findByLabelText("Company");
    await fireEvent.input(company, { target: { value: "Newco" } });
  };
  const submit = (dialog: HTMLElement) =>
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Add to tracker" }),
    );

  it("is sent with the job, and not before the button", async () => {
    const rpc = mountAdd([addRow("Acme", 2)]);
    const { dialog } = await openDialog();
    await add(dialog);
    await addStatus("Phone screen", "Add Phone screen under In progress");
    expect(statusShown()).toBe("Phone screen");
    expect(rpc.mock.calls.map((c) => c[0])).not.toContain("tracker.insertRow");
    await submit(dialog);
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        "tracker.insertRow",
        expect.objectContaining({
          status: "Phone screen",
          newUnder: "In progress",
        }),
      ),
    );
  });

  it("offers one that waits because of another job, and sends its category", async () => {
    const rpc = mountAdd([addRow("Acme", 2)], undefined, {
      pending: [
        {
          id: "q1",
          type: "setStatus",
          key: rowKey("Acme", ""),
          label: "Phone screen",
          newUnder: "",
          attempts: 1,
        },
      ],
    });
    const { dialog } = await openDialog();
    await add(dialog);
    await openStatus();
    await fireEvent.click(statusOption("Phone screen"));
    expect(within(dialog).queryByText(/^New status\./)).toBeNull();
    await submit(dialog);
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        "tracker.insertRow",
        expect.objectContaining({ status: "Phone screen", newUnder: "" }),
      ),
    );
  });

  /** Adds a job with `status` to a board that knows more than its snapshot. */
  const addOver = async (
    status: string,
    extra: { labels?: LabelDef[]; waiting?: PendingWrite[] },
  ) => {
    const snapshot = addSnap([]);
    const schema = must(snapshot.schema ?? undefined);
    const ctl = {
      snapshot,
      rows: [],
      schema: {
        ...schema,
        labels: [...schema.labels, ...(extra.labels ?? [])],
      },
      waiting: extra.waiting ?? [],
      words: wordsFor("google-sheets"),
      added: async () => {},
    };
    const rpc = vi.fn(async () => ({ status: "done", result: null }));
    renderSection(
      AddDialog as never,
      { ctl, open: true, onclose: () => {} },
      { rpc: rpc as never },
    );
    const dialog = await screen.findByRole("dialog", { hidden: true });
    await add(dialog);
    await openStatus();
    await fireEvent.click(statusOption(status));
    await submit(dialog);
    return rpc;
  };

  // A change that is still on its way to the queue is in no snapshot yet.
  it("offers what the board knows beyond its snapshot", async () => {
    const rpc = await addOver("Phone screen", {
      labels: [{ label: "Phone screen", category: "Offer" }],
    });
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        "tracker.insertRow",
        expect.objectContaining({ newUnder: "Offer" }),
      ),
    );
  });

  it("sends the category of a status that an Undo on its way may take out", async () => {
    const rpc = await addOver("Withdrawn", {
      waiting: [
        {
          id: "u1",
          type: "undoStatus",
          key: rowKey("Acme", ""),
          previous: ["Applied"],
          updatedOn: "",
          removes: "Withdrawn",
          attempts: 0,
        },
      ],
    });
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith(
        "tracker.insertRow",
        expect.objectContaining({ status: "Withdrawn", newUnder: "Closed" }),
      ),
    );
  });

  it("Esc closes only the list, and a second Esc the dialog", async () => {
    mountAdd([addRow("Acme", 2)]);
    const { dialog } = await openDialog();
    await add(dialog);
    const box = await openStatus();
    // Claimed, so that the dialog's own `cancel` does not follow.
    expect(await fireEvent.keyDown(box, { key: "Escape" })).toBe(false);
    expect(dialog.hasAttribute("open")).toBe(true);
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement?.id).toBe("pf-status");
    await fireEvent.keyDown(must(document.activeElement ?? undefined), {
      key: "Escape",
    });
    await waitFor(() => expect(dialog.hasAttribute("open")).toBe(false));
  });
});
