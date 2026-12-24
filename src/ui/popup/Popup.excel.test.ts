// @vitest-environment happy-dom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { DUPLICATE_HINT_POPUP_FILE } from "@/ui/job-form/types";
import Popup from "./Popup.svelte";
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
    readOnly: false,
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    ...over,
  };
}

const NAME = "Jobs.xlsx";
/** The profile's Excel file: healthy, id f1. */
const file = (over: Partial<TrackerSnapshot> = {}) =>
  snap({
    backend: "excel-file",
    source: { name: NAME, id: "f1" },
    ...over,
  });

/** What the worker's tracker.storage says about this computer's file. */
const storage = (hasFile: boolean) =>
  vi.fn(async (method: string) => {
    if (method === "tracker.storage")
      return { type: "excel-file", name: NAME, hasFile };
    throw new Error("not configured");
  }) as never;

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
    requestAccess: vi.fn(async () => true),
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  return services;
}

/** Fills Company and Title and clicks Add to tracker. */
const typeAndAdd = async () => {
  const company = await screen.findByLabelText(/^Company/);
  await fireEvent.input(company, { target: { value: "Ajaib" } });
  await fireEvent.input(screen.getByLabelText("Title"), {
    target: { value: "Backend" },
  });
  await fireEvent.click(screen.getByRole("button", { name: "Add to tracker" }));
};

describe("the popup on the Excel file (PRD §7.1, §7.2, §7.3, §8.1)", () => {
  it("a never-opened file shows the set-up line with Set up tracker (§7.3)", async () => {
    const s = mountPopup(null, { rpc: storage(false) });
    expect(
      await inMain().findByText(
        `Your tracker is the Excel file “${NAME}”. Open it on this computer.`,
      ),
    ).toBeTruthy();
    expect(inMain().queryByText("No tracker is set up yet.")).toBeNull();
    await fireEvent.click(
      screen.getByRole("button", { name: "Set up tracker" }),
    );
    expect(s.openOptions).toHaveBeenCalledWith(true);
    expect(s.close).toHaveBeenCalled();
  });

  it("a file problem replaces the form with the message and Set up again (§7.2)", async () => {
    const s = mountPopup(
      file({
        readOnly: true,
        error: {
          code: "NotFound",
          message: "gone",
          reason: "it was moved, renamed or deleted",
        },
        loadedAt: Date.UTC(2026, 11, 24, 14, 2),
      }),
    );
    expect(
      await inMain().findByText(
        `Can't use “${NAME}”: it was moved, renamed or deleted. Showing the copy from 14:02.`,
      ),
    ).toBeTruthy();
    // §8.1 row 8: the view-only screen is not used for files, even read-only.
    expect(inMain().queryByText(/view-only/)).toBeNull();
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    expect(inMain().queryByText(/Adding to/)).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Set up again" }));
    expect(s.openOptions).toHaveBeenCalledWith(true);
    expect(s.close).toHaveBeenCalled();
  });

  it("withdrawn access keeps the form (§7.1)", async () => {
    mountPopup(file({ error: { code: "NoFileAccess", message: "asked" } }));
    expect(await screen.findByLabelText(/^Company/)).toBeTruthy();
    expect(inMain().getByText(/Adding to/)).toBeTruthy();
  });

  it("Add to tracker asks for the file's access in the click (§7.1)", async () => {
    const s = mountPopup(file());
    await typeAndAdd();
    expect(s.requestAccess).toHaveBeenCalledWith("f1");
    expect(await inMain().findByText(`Added to ${NAME}.`)).toBeTruthy();
  });

  it("a refused access keeps what was typed and says why (§7.1)", async () => {
    const s = mountPopup(file(), {
      requestAccess: vi.fn(async () => false),
    });
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Ajaib" } });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    expect(
      await inMain().findByText(
        `Chrome did not allow access to “${NAME}”. The job was not added.`,
      ),
    ).toBeTruthy();
    expect((company as HTMLInputElement).value).toBe("Ajaib");
    expect(inMain().queryByText(`Added to ${NAME}.`)).toBeNull();
    expect(s.rpc).not.toHaveBeenCalledWith(
      "tracker.insertRow",
      expect.anything(),
    );
  });

  it("Open board asks for the file's access first (§7.1)", async () => {
    const s = mountPopup(file());
    await screen.findByLabelText(/^Company/);
    await fireEvent.click(screen.getByRole("button", { name: "Open board" }));
    expect(s.requestAccess).toHaveBeenCalledWith("f1");
    expect(s.openBoard).toHaveBeenCalled();
    expect(s.close).toHaveBeenCalled();
  });

  it("the header shows the file's name plain, with the full name as the tooltip", async () => {
    mountPopup(file());
    await screen.findByLabelText(/^Company/);
    const strong = inMain().getByText(NAME);
    expect(strong.tagName).toBe("STRONG");
    // §8: a name cut short keeps the full name as its tooltip.
    expect(strong.getAttribute("title")).toBe(NAME);
    expect(inMain().queryByRole("link")).toBeNull();
  });

  it("the sheet header keeps its name without a tooltip", async () => {
    mountPopup();
    await screen.findByLabelText(/^Company/);
    expect(inMain().getByText("My tracker").getAttribute("title")).toBeNull();
  });
});

describe("the popup's Excel rows (§8.1)", () => {
  const row = (over: Record<string, unknown> = {}) => ({
    ref: { key: "k" } as never,
    company: "Acme",
    title: "",
    status: ["Applied"],
    addedOn: "2026-10-30",
    extra: {},
    ...over,
  });
  const tracked = () =>
    file({
      rows: [row()],
      schema: {
        columns: {},
        extraHeaders: [],
        statusMode: "single",
        labels: [{ label: "Applied", category: "" }],
        categories: [],
      },
    });

  it("the duplicate notice gets the file's hint, no Open sheet, and the live region says both (§8.1)", async () => {
    mountPopup(tracked());
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    const notice = document.querySelector(".sh-notice") as HTMLElement;
    expect(within(notice).getByText("Already in your tracker")).toBeTruthy();
    expect(notice.querySelector(".dup-hint")?.textContent).toBe(
      DUPLICATE_HINT_POPUP_FILE,
    );
    expect(
      within(notice).queryByRole("button", { name: "Open sheet" }),
    ).toBeNull();
    expect(live().textContent).toBe(
      `Already in tracker: Applied · added 30 Oct ${DUPLICATE_HINT_POPUP_FILE}`,
    );
  });

  it("after an add the footer holds Add another alone, at the right and filled (§8.1)", async () => {
    mountPopup(file({ rows: [] }));
    await typeAndAdd();
    expect(await inMain().findByText(`Added to ${NAME}.`)).toBeTruthy();
    const footer = document.querySelector(".pp-footer") as HTMLElement;
    const buttons = within(footer).getAllByRole("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.textContent).toBe("Add another");
    expect(buttons[0]?.classList.contains("primary")).toBe(true);
    expect(within(footer).queryByText("Open sheet")).toBeNull();
  });
});
