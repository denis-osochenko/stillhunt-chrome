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
import type { Detail } from "@/tracker/details";
import { until } from "@@/test/helpers/until";
import { fakeSiteServices } from "@@/test/helpers/services";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

const DETAILS: Detail[] = [
  { name: "Full name", value: "Alex Morgan" },
  { name: "Email", value: "" },
  { name: "Phone", value: "+48 555 010 199" },
  { name: "LinkedIn", value: "https://linkedin.com/in/alex" },
  { name: "GitHub", value: "" },
  { name: "Website", value: "" },
];

const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  if (original !== undefined)
    Object.defineProperty(navigator, "clipboard", original);
  else Reflect.deleteProperty(navigator, "clipboard");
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
    details: DETAILS,
    ...over,
  };
}

function stubClipboard(writeText = vi.fn(async () => {})) {
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  return writeText;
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
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  return services;
}

/** Visible popup content only: the hidden live region repeats the outcomes. */
const inMain = () => within(document.querySelector("main") as HTMLElement);
const band = () => screen.queryByRole("region", { name: "My details" });
const copyButtons = () =>
  screen
    .queryAllByRole("button", { name: /^Copy / })
    .map((b) => b.getAttribute("aria-label"));

describe("popup: My details band", () => {
  it("is not shown without a tracker", async () => {
    mountPopup(null, {
      rpc: vi.fn(async () => {
        throw new Error("x");
      }) as never,
    });
    expect(await inMain().findByText("No tracker is set up yet.")).toBeTruthy();
    expect(band()).toBeNull();
  });

  it("lists the details with values, in sheet order, with Edit", async () => {
    mountPopup();
    await screen.findByLabelText(/^Company/);
    expect(band()).not.toBeNull();
    expect(copyButtons()).toEqual([
      "Copy Full name",
      "Copy Phone",
      "Copy LinkedIn",
    ]);
    expect(
      screen.getByRole("button", { name: "Copy Phone" }).getAttribute("title"),
    ).toBe("+48 555 010 199");
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("the band comes after the footer, so it is last in the tab order", async () => {
    mountPopup();
    await screen.findByLabelText(/^Company/);
    const footer = document.querySelector(".pp-footer") as HTMLElement;
    const region = band() as HTMLElement;
    expect(
      footer.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
  });

  it("copies the stored value and shows the outcome in the heading and the live region", async () => {
    const writeText = stubClipboard();
    mountPopup();
    await screen.findByLabelText(/^Company/);
    await fireEvent.click(
      screen.getByRole("button", { name: "Copy LinkedIn" }),
    );
    expect(writeText).toHaveBeenCalledWith("https://linkedin.com/in/alex");
    expect(await inMain().findByText("LinkedIn copied")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("LinkedIn copied");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("a failed copy is said in words and keeps the form's draft", async () => {
    stubClipboard(
      vi.fn(async () => {
        throw new Error("denied");
      }),
    );
    mountPopup();
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    const phone = screen.getByRole("button", { name: "Copy Phone" });
    phone.focus();
    await fireEvent.click(phone);
    expect(await inMain().findByText("Couldn't copy Phone")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Couldn't copy Phone");
    expect(document.activeElement).toBe(phone);
    expect((screen.getByLabelText(/^Company/) as HTMLInputElement).value).toBe(
      "Acme",
    );
  });

  it("the outcome goes back to Edit after 2 seconds, and a new copy restarts it", async () => {
    stubClipboard();
    mountPopup();
    await screen.findByLabelText(/^Company/);
    await fireEvent.click(screen.getByRole("button", { name: "Copy Phone" }));
    expect(await inMain().findByText("Phone copied")).toBeTruthy();
    vi.useFakeTimers();
    await vi.advanceTimersByTimeAsync(1500);
    // Not awaited: testing-library's act waits on real timers, which are faked here.
    fireEvent.click(screen.getByRole("button", { name: "Copy Full name" }));
    await vi.advanceTimersByTimeAsync(0);
    expect(inMain().getByText("Full name copied")).toBeTruthy();
    await vi.advanceTimersByTimeAsync(1500);
    expect(inMain().getByText("Full name copied")).toBeTruthy();
    await vi.advanceTimersByTimeAsync(500);
    expect(inMain().queryByText("Full name copied")).toBeNull();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });

  it("Edit opens Settings at My details and closes the popup", async () => {
    const s = mountPopup();
    await screen.findByLabelText(/^Company/);
    await fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await until(() => expect(s.close).toHaveBeenCalled());
    expect(s.rpc).toHaveBeenCalledWith("ui.openOptions", {
      section: "my-details",
    });
  });

  it("with nothing filled in: the add line and Add open Settings at My details", async () => {
    const s = mountPopup(
      snap({ details: DETAILS.map((d) => ({ ...d, value: "" })) }),
    );
    await screen.findByLabelText(/^Company/);
    expect(inMain().getByText("Save what you paste often.")).toBeTruthy();
    expect(copyButtons()).toEqual([]);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    await fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await until(() => expect(s.close).toHaveBeenCalled());
    expect(s.rpc).toHaveBeenCalledWith("ui.openOptions", {
      section: "my-details",
    });
  });

  it("with no detail list at all, the add line shows too", async () => {
    mountPopup(snap({ details: [] }));
    await screen.findByLabelText(/^Company/);
    expect(inMain().getByText("Save what you paste often.")).toBeTruthy();
  });

  it("signed out: copies from the last good copy, without Edit", async () => {
    mountPopup(snap({ error: { code: "AuthExpired", message: "x" } }));
    expect(
      await inMain().findByText("Sign in to Google to add jobs."),
    ).toBeTruthy();
    expect(copyButtons()).toEqual([
      "Copy Full name",
      "Copy Phone",
      "Copy LinkedIn",
    ]);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
  });

  it("signed out with no value: the band is not shown", async () => {
    mountPopup(
      snap({
        error: { code: "AuthExpired", message: "x" },
        details: DETAILS.map((d) => ({ ...d, value: "" })),
      }),
    );
    await inMain().findByText("Sign in to Google to add jobs.");
    expect(band()).toBeNull();
  });

  it("read-only: copies without Edit, and not shown with no value", async () => {
    mountPopup(snap({ readOnly: true }));
    await inMain().findByText(
      "This spreadsheet is view-only, so jobs can't be added.",
    );
    expect(copyButtons()).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("read-only with no value: not shown", async () => {
    mountPopup(
      snap({
        readOnly: true,
        details: DETAILS.map((d) => ({ ...d, value: "" })),
      }),
    );
    await inMain().findByText(
      "This spreadsheet is view-only, so jobs can't be added.",
    );
    expect(band()).toBeNull();
  });

  it("after adding a job, the band shows below the confirmation's footer", async () => {
    mountPopup();
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    expect(
      await screen.findByRole("button", { name: "Open sheet" }),
    ).toBeTruthy();
    expect(band()).not.toBeNull();
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });
});
