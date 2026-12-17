// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "../../service/snapshot";
import { PRODUCT_NAME } from "../../config";
import { currentScheme, setScheme } from "../color-scheme";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

vi.mock("../color-scheme", () => ({
  currentScheme: vi.fn(() => "light"),
  setScheme: vi.fn(async () => {}),
}));

afterEach(() => {
  cleanup();
  vi.mocked(currentScheme).mockReturnValue("light");
  vi.mocked(setScheme).mockClear();
});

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

function mountPopup(
  s: TrackerSnapshot | null = snap(),
  over: Partial<PopupServices> = {},
) {
  const services: PopupServices = {
    rpc: vi.fn(async () => ({ status: "done", result: null })) as never,
    snapshots: { read: vi.fn(async () => s), subscribe: () => () => {} },
    activeTab: async () => ({ id: 1, url: "https://x.test/j" }),
    drafts: {
      read: async () => null,
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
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
    expect(await screen.findByText("No tracker is set up yet.")).toBeTruthy();
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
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
      await screen.findByText("Sign in to Google to add jobs."),
    ).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    expect(s.openOptions).toHaveBeenCalledWith(false);
    expect(s.close).toHaveBeenCalled();
  });

  it("read-only view", async () => {
    const s = mountPopup(snap({ readOnly: true }));
    expect(
      await screen.findByText(
        "This spreadsheet is view-only, so jobs can't be added.",
      ),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Open sheet" }));
    expect(s.openSheet).toHaveBeenCalledWith("sheet1");
  });

  it("form has a visible label per field and focuses Company", async () => {
    mountPopup();
    const company = await screen.findByLabelText(/^Company/);
    for (const l of ["Title", "Link", "Status", "Salary"])
      expect(screen.getByLabelText(l)).toBeTruthy();
    expect(screen.getByText("(required)")).toBeTruthy();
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
    expect(await screen.findByText("Added to My tracker.")).toBeTruthy();
  });

  it("duplicate disables Add and offers Open sheet", async () => {
    const s = mountPopup(
      snap({
        rows: [
          {
            ref: { key: "k" } as never,
            company: "Acme",
            title: "",
            status: ["Applied"],
            addedOn: "2026-10-30",
            extra: {},
          },
        ],
      }),
    );
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    expect(
      screen.getByText("Already in tracker: Applied · added 30 Oct"),
    ).toBeTruthy();
    expect(
      (
        screen.getByRole("button", {
          name: "Add to tracker",
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(true);
    await fireEvent.click(screen.getByRole("button", { name: "Open sheet" }));
    expect(s.openSheet).toHaveBeenCalledWith("sheet1");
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
    await screen.findByText(/Can't reach Google/);
    await fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Added to My tracker.")).toBeTruthy();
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
      await screen.findByText("This spreadsheet is view-only."),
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
    await screen.findByText(/view-only, so jobs can't be added/);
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

  it("Settings link opens the settings page", async () => {
    const s = mountPopup();
    await screen.findByLabelText(/^Company/);
    await fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(s.openOptions).toHaveBeenCalledWith(false);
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
      categories: [],
    },
    ...over,
  });

describe("Popup header", () => {
  it("shows the product name and the tracker line", async () => {
    mountPopup();
    await screen.findByLabelText(/^Company/);
    expect(screen.getByRole("heading", { name: PRODUCT_NAME })).toBeTruthy();
    expect(screen.getByText("My tracker").parentElement?.textContent).toBe(
      "Adding to My tracker",
    );
  });

  it("omits the tracker line without a tracker", async () => {
    mountPopup(null, {
      rpc: vi.fn(async () => {
        throw new Error("x");
      }) as never,
    });
    await screen.findByText("No tracker is set up yet.");
    expect(screen.queryByText(/Adding to/)).toBeNull();
  });

  it("the theme toggle sets the opposite scheme and flips its label", async () => {
    mountPopup();
    await screen.findByLabelText(/^Company/);
    await fireEvent.click(
      screen.getByRole("button", { name: "Use dark theme" }),
    );
    expect(setScheme).toHaveBeenCalledWith("dark");
    await fireEvent.click(
      screen.getByRole("button", { name: "Use light theme" }),
    );
    expect(setScheme).toHaveBeenLastCalledWith("light");
    expect(screen.getByRole("button", { name: "Use dark theme" })).toBeTruthy();
  });

  it("starts from the current scheme", async () => {
    vi.mocked(currentScheme).mockReturnValue("dark");
    mountPopup();
    await screen.findByLabelText(/^Company/);
    expect(
      screen.getByRole("button", { name: "Use light theme" }),
    ).toBeTruthy();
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

  it("the status dot follows the label's category; none for the empty choice", async () => {
    mountPopup(tracked({ rows: [] }));
    const select = (await screen.findByLabelText(
      "Status",
    )) as HTMLSelectElement;
    const dot = () =>
      document.querySelector<HTMLElement>('[data-testid="status-dot"]');
    expect(dot()?.style.backgroundColor.toLowerCase()).toBe("#5e7d6e");
    for (const [label, hex] of [
      ["Tech interview", "#b7791f"],
      ["Offer", "#2f855a"],
      ["Rejected", "#718096"],
      ["Applied", "#5e7d6e"],
    ] as const) {
      await fireEvent.change(select, { target: { value: label } });
      expect(dot()?.style.backgroundColor.toLowerCase()).toBe(hex);
    }
    await fireEvent.change(select, { target: { value: "" } });
    expect(dot()).toBeNull();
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

  it("a duplicate shows an amber notice under Title with Open sheet and the hint", async () => {
    const s = mountPopup(tracked());
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    const notice = screen.getByRole("status");
    expect(notice.textContent).toContain(
      "Already in tracker: Applied · added 30 Oct",
    );
    const title = screen.getByLabelText("Title");
    expect(
      title.compareDocumentPosition(notice) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Change the company or title to add a different role. To update this one, edit its row in the sheet.",
      ),
    ).toBeTruthy();
    await fireEvent.click(
      notice.querySelector<HTMLButtonElement>("button") as HTMLElement,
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

  it("an add shows the written row, the LinkedIn line and Open sheet", async () => {
    const s = await add(tracked({ rows: [] }), {
      status: "done",
      result: null,
    });
    expect(await screen.findByText("Added to My tracker.")).toBeTruthy();
    expect(screen.getByText("Ajaib")).toBeTruthy();
    expect(screen.getByText("Backend")).toBeTruthy();
    expect(screen.getByText("Tech interview")).toBeTruthy();
    expect(screen.getByText("on apply.test")).toBeTruthy();
    expect(
      screen.getByText("LinkedIn cards for this company now show its status."),
    ).toBeTruthy();
    expect(screen.queryByLabelText(/^Company/)).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Open sheet" }));
    expect(s.openSheet).toHaveBeenCalledWith("sheet1");
  });

  it("a queued add shows the confirmation without the LinkedIn line", async () => {
    await add(tracked({ rows: [] }), {
      status: "queued",
      error: { code: "Offline", message: "x" },
    });
    expect(
      await screen.findByText(
        "Saved here. It will be added when the tracker is reachable.",
      ),
    ).toBeTruthy();
    expect(screen.getByText("Ajaib")).toBeTruthy();
    expect(screen.queryByText(/LinkedIn cards/)).toBeNull();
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

  it("a failure keeps the form, with Try again", async () => {
    await add(tracked({ rows: [] }), {
      status: "failed",
      error: { code: "Offline", message: "x" },
    });
    await screen.findByText(/Can't reach Google/);
    expect(screen.getByLabelText(/^Company/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add another" })).toBeNull();
  });
});
