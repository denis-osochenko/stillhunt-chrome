// @vitest-environment happy-dom
// my-details PRD §5.3, §7: the band inside the popup.
import { cleanup, fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeSiteServices } from "@@/test/helpers/services";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const snap = (over: Partial<TrackerSnapshot> = {}): TrackerSnapshot => ({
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
  details: [
    { name: "LinkedIn", value: "in/alex" },
    { name: "GitHub", value: "gh/alex" },
  ],
  unknownLabels: [],
  readOnly: false,
  loadedAt: 1,
  stale: false,
  pendingWrites: 0,
  ...over,
});

/** Lets the popup's promises settle without moving the clock. */
const settle = async () => {
  await vi.advanceTimersByTimeAsync(0);
  await tick();
};

async function mount(s = snap(), over: Partial<PopupServices> = {}) {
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
    openSheet: vi.fn(async () => {}),
    openDetails: vi.fn(async () => {}),
    copyText: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  await settle();
  return services;
}

const live = () => screen.getByRole("status");
const button = (name: string) => screen.getByRole("button", { name });
const press = async (name: string) => {
  await fireEvent.click(button(name));
  await settle();
};

describe("Popup My details band", () => {
  it("comes after the footer, last in the tab order, with Company focused", async () => {
    await mount();
    const main = document.querySelector("main") as HTMLElement;
    expect(main.lastElementChild?.classList.contains("details")).toBe(true);
    const stops = [...main.querySelectorAll("input, select, button")];
    expect(stops.slice(-4)).toEqual([
      button("Add to tracker"),
      button("Edit"),
      button("Copy LinkedIn"),
      button("Copy GitHub"),
    ]);
    expect(document.activeElement).toBe(screen.getByLabelText("Company"));
  });

  it("a copy is announced once by the one live region, keeps focus and leaves the form", async () => {
    const s = await mount();
    const company = screen.getByLabelText("Company") as HTMLInputElement;
    await fireEvent.input(company, { target: { value: "Acme" } });
    await vi.advanceTimersByTimeAsync(200);
    vi.mocked(s.drafts.write).mockClear();
    button("Copy LinkedIn").focus();
    await press("Copy LinkedIn");
    expect(s.copyText).toHaveBeenCalledWith("in/alex");
    expect(live().textContent).toBe("LinkedIn copied");
    expect(document.querySelectorAll("[role=status]")).toHaveLength(1);
    expect(document.activeElement).toBe(button("Copy LinkedIn"));
    expect(company.value).toBe("Acme");
    expect(s.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    await tick();
    expect(live().textContent).toBe("");
    expect(button("Edit")).toBeTruthy();
    expect(s.drafts.write).not.toHaveBeenCalled();
    expect(s.drafts.drop).not.toHaveBeenCalled();
  });

  it("does not repeat the form's outcome when the copy's ends, and says its next one", async () => {
    const rpc = vi.fn(async () => ({
      status: "failed",
      error: { code: "Forbidden", message: "Not allowed." },
    }));
    await mount(snap(), { rpc: rpc as never });
    const company = screen.getByLabelText("Company");
    await fireEvent.input(company, { target: { value: "Acme" } });
    await press("Add to tracker");
    const failure = live().textContent;
    expect(failure).not.toBe("");
    await press("Copy GitHub");
    expect(live().textContent).toBe("GitHub copied");
    await vi.advanceTimersByTimeAsync(2000);
    await tick();
    expect(live().textContent).toBe("");
    await press("Add to tracker");
    expect(live().textContent).toBe(failure);
  });

  it("a failed copy is said too", async () => {
    await mount(snap(), {
      copyText: vi.fn(async () => {
        throw new Error("denied");
      }),
    });
    await press("Copy GitHub");
    expect(live().textContent).toBe("Couldn't copy GitHub");
  });

  it("shows below the confirmation's footer", async () => {
    await mount();
    await fireEvent.input(screen.getByLabelText("Company"), {
      target: { value: "Acme" },
    });
    await press("Add to tracker");
    expect(button("Add another")).toBeTruthy();
    const main = document.querySelector("main") as HTMLElement;
    expect(main.lastElementChild?.classList.contains("details")).toBe(true);
    await press("Copy LinkedIn");
    expect(live().textContent).toBe("LinkedIn copied");
  });

  it("Edit opens My details and closes the popup", async () => {
    const s = await mount();
    await press("Edit");
    expect(s.openDetails).toHaveBeenCalled();
    expect(s.close).toHaveBeenCalled();
  });

  it("is absent without a tracker", async () => {
    await mount(snap({ backend: null }));
    expect(screen.queryByText("My details")).toBeNull();
  });
});
