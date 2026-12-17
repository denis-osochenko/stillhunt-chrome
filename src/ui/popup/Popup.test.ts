// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "../../service/snapshot";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(cleanup);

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
    for (const l of ["Title", "Link", "Status", "Salary", "Notes"])
      expect(screen.getByLabelText(l)).toBeTruthy();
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
    expect((await screen.findByRole("status")).textContent).toBe(
      "Added to My tracker.",
    );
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
    expect(screen.getByRole("status").textContent).toBe(
      "Already in tracker: Applied · added 30 Oct",
    );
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
    expect((await screen.findByRole("status")).textContent).toBe(
      "Added to My tracker.",
    );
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
    expect((await screen.findByRole("status")).textContent).toBe(
      "This spreadsheet is view-only.",
    );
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
    expect(screen.getByText("*").getAttribute("aria-hidden")).toBe("true");
  });
});
