// @vitest-environment happy-dom
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Detail } from "@/tracker/details";
import { must } from "@@/test/helpers/must";
import { fakeSiteServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

const DETAILS = [
  { name: "LinkedIn", value: "https://l.example/in/a" },
  { name: "Website", value: "" },
  { name: "Phone", value: "+48 555" },
];

function snap(
  over: Partial<TrackerSnapshot> = {},
  details: Detail[] = DETAILS,
): TrackerSnapshot {
  const base = settingsSnap();
  return settingsSnap({
    schema: { ...must(base.schema ?? undefined), details },
    ...over,
  });
}

/** The popup, once its first view is up. */
async function mount(s: TrackerSnapshot, over: Partial<PopupServices> = {}) {
  const services: PopupServices = {
    rpc: vi.fn(async () => ({ status: "done", result: null })) as never,
    snapshots: { read: async () => s, subscribe: () => () => {} },
    sites: fakeSiteServices(),
    activeTab: async () => ({ id: 1, url: "https://x.test/j" }),
    drafts: {
      read: async () => null,
      write: vi.fn(async () => {}),
      drop: vi.fn(async () => {}),
    },
    openOptions: vi.fn(async () => {}),
    openBoard: vi.fn(async () => {}),
    openDetails: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    copy: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
  const view = render(Popup, { props: { services } });
  await until(() =>
    expect(document.querySelectorAll("main button").length).toBeGreaterThan(1),
  );
  return { ...view, services };
}

const band = () => screen.queryByRole("region", { name: "My details" });
const inBand = () => within(must(band()));
const live = () => must(screen.getAllByRole("status")[0]);

describe("My details in the popup", () => {
  it("has one button per detail with a value, in sheet order, last in the popup", async () => {
    await mount(snap());
    const names = inBand()
      .getAllByRole("button", { name: /^Copy/ })
      .map((b) => b.getAttribute("aria-label"));
    expect(names).toEqual(["Copy LinkedIn", "Copy Phone"]);
    expect(document.querySelector("main")?.lastElementChild).toBe(band());
    const phone = inBand().getByRole("button", { name: "Copy Phone" });
    expect(phone.title).toBe("+48 555");
    expect(phone.textContent?.trim()).toBe("Phone");
    expect(document.activeElement).toBe(screen.getByLabelText(/^Company/));
  });

  it("copies, says so in words, and leaves the form and the popup alone", async () => {
    const { services } = await mount(snap());
    const company = screen.getByLabelText<HTMLInputElement>(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    const phone = inBand().getByRole("button", { name: "Copy Phone" });
    phone.focus();
    await fireEvent.click(phone);
    expect(services.copy).toHaveBeenCalledExactlyOnceWith("+48 555");
    await until(() => expect(live().textContent).toBe("Phone copied"));
    expect(inBand().getByText("Phone copied")).toBeTruthy();
    expect(inBand().queryByRole("button", { name: "Edit" })).toBeNull();
    expect(phone.classList).toContain("copied");
    expect(document.activeElement).toBe(phone);
    expect(company.value).toBe("Acme");
    expect(services.close).not.toHaveBeenCalled();
    expect(services.rpc).not.toHaveBeenCalled();
    await fireEvent.click(
      inBand().getByRole("button", { name: "Copy LinkedIn" }),
    );
    await until(() => expect(live().textContent).toBe("LinkedIn copied"));
    expect(phone.classList).not.toContain("copied");
  });

  it("says when it could not copy", async () => {
    await mount(snap(), { copy: () => Promise.reject(new Error("no")) });
    const phone = inBand().getByRole("button", { name: "Copy Phone" });
    await fireEvent.click(phone);
    await until(() => expect(live().textContent).toBe("Couldn't copy Phone"));
    expect(phone.classList).toContain("failed");
    expect(phone.classList).not.toContain("copied");
  });

  it("Edit opens the section and closes the popup", async () => {
    const { services } = await mount(snap());
    await fireEvent.click(inBand().getByRole("button", { name: "Edit" }));
    expect(services.openDetails).toHaveBeenCalledOnce();
    await until(() => expect(services.close).toHaveBeenCalled());
  });

  it("with nothing filled in, one row with Add", async () => {
    const { services } = await mount(snap({}, []));
    expect(inBand().getByText("Save what you paste often.")).toBeTruthy();
    expect(inBand().getAllByRole("button")).toHaveLength(1);
    await fireEvent.click(inBand().getByRole("button", { name: "Add" }));
    expect(services.openDetails).toHaveBeenCalledOnce();
  });

  it.each([
    [
      "a lapsed sign-in",
      { stale: true, error: { code: "AuthExpired", message: "" } },
    ],
    ["a read-only tracker", { readOnly: true }],
  ] as const)("%s: copies, without Edit", async (_what, over) => {
    const { services } = await mount(snap(over));
    expect(inBand().queryByRole("button", { name: "Edit" })).toBeNull();
    await fireEvent.click(inBand().getByRole("button", { name: "Copy Phone" }));
    expect(services.copy).toHaveBeenCalledWith("+48 555");
  });

  it.each([
    ["read-only with nothing filled in", snap({ readOnly: true }, [])],
    ["no tracker", snap({ backend: null })],
  ])("is not shown: %s", async (_what, s) => {
    await mount(s);
    expect(band()).toBeNull();
  });

  it("stays below the confirmation of an added job", async () => {
    await mount(snap());
    await fireEvent.input(screen.getByLabelText(/^Company/), {
      target: { value: "Acme" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    await screen.findByRole("button", { name: "Add another" });
    expect(inBand().getByRole("button", { name: "Edit" })).toBeTruthy();
    const said = live().textContent;
    expect(said).not.toBe("");
    vi.useFakeTimers();
    try {
      await fireEvent.click(
        inBand().getByRole("button", { name: "Copy Phone" }),
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(live().textContent).toBe("Phone copied");
      // The older words are not announced a second time.
      await vi.advanceTimersByTimeAsync(2000);
      expect(live().textContent).toBe("");
    } finally {
      vi.useRealTimers();
    }
  });
});
