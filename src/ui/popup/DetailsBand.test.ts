// @vitest-environment happy-dom
/** The band inside the popup (my-details PRD §5, §7). */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { until } from "@@/test/helpers/until";
import { fakeSiteServices } from "@@/test/helpers/services";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const DETAILS = [
  { name: "Full name", value: "Alex Morgan" },
  { name: "Email", value: "" },
  { name: "LinkedIn", value: "https://linkedin.com/in/alex" },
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

function mount(
  s: TrackerSnapshot | null = snap(),
  over: Partial<PopupServices> = {},
) {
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
    copyText: vi.fn(async () => {}),
    openSheet: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  return services;
}

const main = () => document.querySelector("main") as HTMLElement;
const band = () => main().querySelector<HTMLElement>("section.details");
const inBand = () => within(band() as HTMLElement);
const live = () => document.querySelector("main")?.previousElementSibling;
const shown = () => until(() => expect(band()).not.toBeNull());
const copyButton = (name: string) =>
  screen.getByRole("button", { name: `Copy ${name}` });
const copyNames = () =>
  inBand()
    .queryAllByRole("button", { name: /^Copy / })
    .map((b) => b.getAttribute("aria-label"));
const buttonNamed = (name: string) => inBand().queryByRole("button", { name });

describe("Details band by popup state", () => {
  it("form: a button per filled detail in order, Edit, last in main", async () => {
    mount();
    await shown();
    expect(inBand().getByRole("heading", { name: "My details" })).toBeTruthy();
    expect(copyNames()).toEqual(["Copy Full name", "Copy LinkedIn"]);
    expect(buttonNamed("Edit")).toBeTruthy();
    expect(main().lastElementChild).toBe(band());
  });

  it("a button has its name, its value as tooltip, a hidden icon and no submit", async () => {
    mount();
    await shown();
    const b = copyButton("LinkedIn");
    expect(b.textContent?.trim()).toBe("LinkedIn");
    expect(b.getAttribute("title")).toBe("https://linkedin.com/in/alex");
    expect(b.getAttribute("type")).toBe("button");
    expect(b.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("form with nothing filled: the hint and Add, which opens Settings and closes", async () => {
    const s = mount(snap({ details: [{ name: "Phone", value: "" }] }));
    await shown();
    expect(inBand().getByRole("heading", { name: "My details" })).toBeTruthy();
    expect(inBand().getByText("Save what you paste often.")).toBeTruthy();
    expect(copyNames()).toEqual([]);
    expect(buttonNamed("Edit")).toBeNull();
    await fireEvent.click(buttonNamed("Add") as HTMLElement);
    await until(() => expect(s.close).toHaveBeenCalled());
    expect(s.openDetails).toHaveBeenCalledOnce();
  });

  it("Edit opens Settings, then closes the popup", async () => {
    let opened = () => {};
    const s = mount(snap(), {
      openDetails: vi.fn(() => new Promise<void>((r) => (opened = r))),
    });
    await shown();
    await fireEvent.click(buttonNamed("Edit") as HTMLElement);
    expect(s.openDetails).toHaveBeenCalledOnce();
    expect(s.close).not.toHaveBeenCalled();
    opened();
    await until(() => expect(s.close).toHaveBeenCalled());
  });

  it.each([
    ["sign-in", { error: { code: "AuthExpired" as const, message: "x" } }],
    ["read-only", { readOnly: true }],
  ])("%s: the details without Edit; gone when none is filled", async (_, o) => {
    const s = mount(snap(o));
    await shown();
    expect(copyNames()).toEqual(["Copy Full name", "Copy LinkedIn"]);
    expect(buttonNamed("Edit")).toBeNull();
    expect(main().lastElementChild).toBe(band());
    await fireEvent.click(copyButton("Full name"));
    expect(s.copyText).toHaveBeenCalledWith("Alex Morgan");
    cleanup();
    mount(snap({ ...o, details: [{ name: "Phone", value: "" }] }));
    await until(() => expect(main().querySelector(".body")).not.toBeNull());
    expect(band()).toBeNull();
  });

  it.each([
    ["setup", null],
    ["details not read yet", snap({ details: undefined })],
  ])("%s: no band", async (_, s) => {
    mount(s, {
      rpc: vi.fn(async () => {
        throw new Error("x");
      }) as never,
    });
    await until(() =>
      expect(main().querySelector(".body, form")).not.toBeNull(),
    );
    expect(band()).toBeNull();
  });

  it("confirmation: the band is below its footer", async () => {
    mount();
    const company = await screen.findByLabelText(/^Company/);
    await fireEvent.input(company, { target: { value: "Acme" } });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    await screen.findByRole("button", { name: "Add another" });
    expect(main().lastElementChild).toBe(band());
    expect(buttonNamed("Edit")).toBeTruthy();
  });
});

describe("Details band copying", () => {
  it.each([
    ["copied", async () => {}, "LinkedIn copied"],
    ["failed", () => Promise.reject(new Error("no")), "Couldn't copy LinkedIn"],
  ])("%s: words for 2 seconds in place of Edit", async (cls, copy, text) => {
    const s = mount(snap(), { copyText: vi.fn(copy) });
    await shown();
    vi.useFakeTimers();
    const b = copyButton("LinkedIn");
    b.focus();
    await fireEvent.click(b);
    await vi.advanceTimersByTimeAsync(0);
    expect(s.copyText).toHaveBeenCalledWith("https://linkedin.com/in/alex");
    expect(band()?.querySelector(".outcome")?.textContent).toBe(text);
    expect(buttonNamed("Edit")).toBeNull();
    expect(b.classList.contains(cls)).toBe(true);
    expect(copyButton("Full name").classList.contains(cls)).toBe(false);
    expect(b.querySelector(`[data-icon="check"]`) !== null).toBe(
      cls === "copied",
    );
    expect(document.activeElement).toBe(b);
    expect((b as HTMLButtonElement).disabled).toBe(false);
    expect(live()?.textContent).toBe(text);
    expect(s.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2000);
    expect(band()?.querySelector(".outcome")).toBeNull();
    expect(buttonNamed("Edit")).toBeTruthy();
    expect(b.classList.contains(cls)).toBe(false);
    expect(live()?.textContent).toBe("");
  });

  it("one live region, not atomic; the visible outcome is not a second one", async () => {
    mount();
    await shown();
    await fireEvent.click(copyButton("LinkedIn"));
    await until(() => expect(live()?.textContent).toBe("LinkedIn copied"));
    expect(screen.getAllByRole("status")).toEqual([live()]);
    expect(live()?.getAttribute("aria-atomic")).toBe("false");
    expect(live()?.children).toHaveLength(2);
    expect(band()?.querySelector("[aria-live], [role=alert]")).toBeNull();
  });

  it("leaves the form, its draft and the initial focus alone", async () => {
    const s = mount();
    const company = (await screen.findByLabelText(
      /^Company/,
    )) as HTMLInputElement;
    await shown();
    expect(document.activeElement).toBe(company);
    vi.useFakeTimers();
    await fireEvent.input(company, { target: { value: "Acme" } });
    await vi.advanceTimersByTimeAsync(5000);
    vi.mocked(s.drafts.write).mockClear();
    await fireEvent.click(copyButton("LinkedIn"));
    await vi.advanceTimersByTimeAsync(5000);
    expect(company.value).toBe("Acme");
    expect(s.drafts.write).not.toHaveBeenCalled();
    expect(s.drafts.drop).not.toHaveBeenCalled();
    expect(s.rpc).not.toHaveBeenCalled();
  });
});
