// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Detail } from "@/tracker/details";
import { fakeSiteServices } from "@@/test/helpers/services";
import { until } from "@@/test/helpers/until";
import { OUTCOME_MS } from "./details-band.svelte";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const DETAILS: Detail[] = [
  { name: "Full name", value: "Ada Lovelace" },
  { name: "Email", value: "" },
  { name: "Phone", value: "+44 20 7946 0000" },
  { name: "LinkedIn", value: "https://www.linkedin.com/in/ada" },
];

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My tracker", id: "sheet1" },
    schema: {
      columns: {},
      extraHeaders: [],
      statusMode: "single",
      labels: [{ label: "Saved", category: "" }],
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

function mountPopup(
  s: TrackerSnapshot | null = snap(),
  over: Partial<PopupServices> = {},
) {
  let push: (s: TrackerSnapshot) => void = () => {};
  const services: PopupServices = {
    rpc: vi.fn(async () => ({ status: "done", result: null })) as never,
    snapshots: {
      read: vi.fn(async () => s),
      subscribe: (cb) => {
        push = cb;
        return () => {};
      },
    },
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
    openDetails: vi.fn(async () => {}),
    copy: vi.fn(async () => true),
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  return { services, push: (next: TrackerSnapshot) => push(next) };
}

const band = () => document.querySelector(".details-band");
const copyButtons = () =>
  screen.queryAllByRole("button", { name: /^Copy / }).map((b) => b.textContent);
/** The popup's one live region: the first element with the role. */
const live = () => screen.getAllByRole("status")[0];
const ready = () => screen.findByRole("button", { name: "Copy Phone" });

describe("Popup: My details", () => {
  it("shows one button per detail that has a value, in sheet order", async () => {
    mountPopup();
    await ready();
    expect(copyButtons().map((t) => t?.trim())).toEqual([
      "Full name",
      "Phone",
      "LinkedIn",
    ]);
    expect(screen.queryByRole("button", { name: "Copy Email" })).toBeNull();
    expect(screen.getByRole("heading", { name: "My details" })).toBeTruthy();
  });
  it("comes last in the popup, after the footer", async () => {
    mountPopup();
    await ready();
    const main = document.querySelector("main");
    expect(main?.lastElementChild).toBe(band());
    const buttons = screen.getAllByRole("button");
    const add = buttons.indexOf(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    const edit = buttons.indexOf(screen.getByRole("button", { name: "Edit" }));
    expect(add).toBeGreaterThan(-1);
    expect(edit).toBeGreaterThan(add);
    expect(buttons.at(-1)).toBe(
      screen.getByRole("button", { name: "Copy LinkedIn" }),
    );
  });
  it("copies exactly the stored value and says so in the one live region", async () => {
    const { services } = mountPopup();
    await fireEvent.click(await ready());
    expect(services.copy).toHaveBeenCalledExactlyOnceWith("+44 20 7946 0000");
    await until(() => expect(live()?.textContent).toBe("Phone copied"));
    expect(band()?.textContent).toContain("Phone copied");
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Copy Phone" })
        .classList.contains("copied"),
    ).toBe(true);
    expect(services.close).not.toHaveBeenCalled();
  });
  it("says a refused copy in words", async () => {
    mountPopup(snap(), { copy: vi.fn(async () => false) });
    await fireEvent.click(await ready());
    await until(() => expect(live()?.textContent).toBe("Couldn't copy Phone"));
    expect(band()?.textContent).toContain("Couldn't copy Phone");
    const button = screen.getByRole("button", { name: "Copy Phone" });
    expect(button.classList.contains("failed")).toBe(true);
    expect(button.classList.contains("copied")).toBe(false);
  });
  it("clears the outcome after two seconds and brings Edit back", async () => {
    mountPopup();
    const phone = await ready();
    vi.useFakeTimers();
    await fireEvent.click(phone);
    await vi.advanceTimersByTimeAsync(OUTCOME_MS - 1);
    expect(live()?.textContent).toBe("Phone copied");
    await fireEvent.click(
      screen.getByRole("button", { name: "Copy LinkedIn" }),
    );
    await vi.advanceTimersByTimeAsync(OUTCOME_MS - 1);
    expect(live()?.textContent).toBe("LinkedIn copied");
    expect(band()?.textContent).not.toContain("Phone copied");
    await vi.advanceTimersByTimeAsync(1);
    expect(live()?.textContent).toBe("");
    expect(band()?.textContent).not.toContain("copied");
    expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
  });
  it("keeps what was typed in the job form, and writes no draft of its own", async () => {
    const { services } = mountPopup();
    const company = (await screen.findByLabelText(
      /^Company/,
    )) as HTMLInputElement;
    await fireEvent.input(company, { target: { value: "Acme" } });
    const drafts = vi.mocked(services.drafts.write).mock.calls.length;
    await fireEvent.click(screen.getByRole("button", { name: "Copy Phone" }));
    await until(() => expect(live()?.textContent).toBe("Phone copied"));
    expect(company.value).toBe("Acme");
    expect(services.rpc).not.toHaveBeenCalled();
    expect(vi.mocked(services.drafts.write).mock.calls.length).toBe(drafts);
    expect(services.drafts.drop).not.toHaveBeenCalled();
  });
  it("leaves the initial focus on Company", async () => {
    mountPopup();
    await ready();
    expect(document.activeElement).toBe(screen.getByLabelText(/^Company/));
  });
  it("Edit opens Settings at the section and closes the popup", async () => {
    const { services } = mountPopup();
    await ready();
    await fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    await until(() => expect(services.close).toHaveBeenCalled());
    expect(services.openDetails).toHaveBeenCalledTimes(1);
    expect(services.openOptions).not.toHaveBeenCalled();
  });

  describe("in each popup state", () => {
    it("is not shown when no tracker is connected", async () => {
      mountPopup(null, {
        rpc: vi.fn(async () => {
          throw new Error("x");
        }) as never,
      });
      await screen.findByText("No tracker is set up yet.");
      expect(band()).toBeNull();
    });
    it("offers Add when nothing is filled in", async () => {
      const { services } = mountPopup(
        snap({ details: [{ name: "Email", value: "" }] }),
      );
      const add = await screen.findByRole("button", { name: "Add" });
      expect(band()?.textContent).toContain("My details");
      expect(band()?.textContent).toContain("Save what you paste often.");
      expect(copyButtons()).toEqual([]);
      expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
      await fireEvent.click(add);
      await until(() => expect(services.close).toHaveBeenCalled());
      expect(services.openDetails).toHaveBeenCalledTimes(1);
    });
    it("offers Add for a copy of the tracker stored without details", async () => {
      mountPopup(snap({ details: undefined }));
      expect(await screen.findByRole("button", { name: "Add" })).toBeTruthy();
    });
    it("keeps the last good copy's details after a lapsed sign-in, without Edit", async () => {
      const { services } = mountPopup(
        snap({ error: { code: "AuthExpired", message: "x" } }),
      );
      await screen.findByText("Sign in to Google to add jobs.");
      await fireEvent.click(screen.getByRole("button", { name: "Copy Phone" }));
      expect(services.copy).toHaveBeenCalledWith("+44 20 7946 0000");
      expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
      expect(screen.queryByRole("button", { name: "Add" })).toBeNull();
    });
    it("is not shown after a lapsed sign-in when no detail has a value", async () => {
      mountPopup(
        snap({
          error: { code: "AuthExpired", message: "x" },
          details: [{ name: "Email", value: "" }],
        }),
      );
      await screen.findByText("Sign in to Google to add jobs.");
      expect(band()).toBeNull();
    });
    it("shows the details of a read-only tracker without Edit", async () => {
      mountPopup(snap({ readOnly: true }));
      await screen.findByText(/view-only/);
      expect(copyButtons()).toHaveLength(3);
      expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    });
    it("is not shown on a read-only tracker when no detail has a value", async () => {
      mountPopup(snap({ readOnly: true, details: [] }));
      await screen.findByText(/view-only/);
      expect(band()).toBeNull();
    });
    it("stays below the confirmation after adding a job", async () => {
      mountPopup();
      const company = await screen.findByLabelText(/^Company/);
      await fireEvent.input(company, { target: { value: "Acme" } });
      await fireEvent.click(
        screen.getByRole("button", { name: "Add to tracker" }),
      );
      await screen.findByRole("button", { name: "Add another" });
      expect(document.querySelector("main")?.lastElementChild).toBe(band());
      expect(copyButtons()).toHaveLength(3);
      expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
    });
    it("follows a snapshot pushed while the popup is open", async () => {
      const { push } = mountPopup();
      await ready();
      push(
        snap({
          details: [{ name: "GitHub", value: "https://github.com/ada" }],
        }),
      );
      await screen.findByRole("button", { name: "Copy GitHub" });
      expect(copyButtons()).toHaveLength(1);
    });
  });

  it("shows the value as the button's tooltip", async () => {
    mountPopup();
    expect((await ready()).getAttribute("title")).toBe("+44 20 7946 0000");
  });
});
