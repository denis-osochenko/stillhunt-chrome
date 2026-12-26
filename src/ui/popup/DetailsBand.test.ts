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
import type { Detail } from "@/tracker/types";
import { must } from "@@/test/helpers/must";
import { fakeSiteServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(cleanup);

const DETAILS: Detail[] = [
  { name: "Phone", value: "+48 555 010 199" },
  { name: "Website", value: "" },
  { name: "LinkedIn", value: "https://linkedin.com/in/alex" },
];

function snap(
  details: Detail[] | undefined,
  over: Partial<TrackerSnapshot> = {},
): TrackerSnapshot {
  const s = settingsSnap(over);
  if (s.schema && details) s.schema = { ...s.schema, details };
  return s;
}

function mount(
  s: TrackerSnapshot | null,
  over: Partial<PopupServices> = {},
): PopupServices {
  const services: PopupServices = {
    rpc: vi.fn(async () => ({ status: "done", result: null })) as never,
    snapshots: { read: async () => s, subscribe: () => () => {} },
    sites: fakeSiteServices(),
    activeTab: async () => ({ id: 1, url: "https://x.test/j" }),
    drafts: {
      read: async () => null,
      write: vi.fn(async () => {}),
      drop: async () => {},
    },
    openOptions: async () => {},
    openBoard: async () => {},
    openDetails: vi.fn(async () => {}),
    copy: vi.fn(async () => {}),
    openSheet: async () => {},
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  return services;
}

const band = () => screen.findByRole("region", { name: "My details" });
const noBand = () =>
  expect(screen.queryByRole("region", { name: "My details" })).toBeNull();
const names = (el: HTMLElement) =>
  within(el)
    .queryAllByRole("button")
    .map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());

describe("the My details band", () => {
  it("has a button per detail with a value, in sheet order, after the footer", async () => {
    mount(snap(DETAILS));
    const el = await band();
    expect(names(el)).toEqual(["Edit", "Copy Phone", "Copy LinkedIn"]);
    expect(screen.getByRole("button", { name: "Copy Phone" }).title).toBe(
      "+48 555 010 199",
    );
    expect(document.querySelector("main")?.lastElementChild).toBe(el);
    expect(document.activeElement).toBe(screen.getByLabelText(/^Company/));
  });

  it("copies on a click, says so in the one live region, and leaves the form alone", async () => {
    const s = mount(snap(DETAILS));
    const el = await band();
    const company = screen.getByLabelText(/^Company/) as HTMLInputElement;
    await fireEvent.input(company, { target: { value: "Acme" } });
    const b = screen.getByRole("button", { name: "Copy LinkedIn" });
    b.focus();
    await fireEvent.click(b);
    expect(s.copy).toHaveBeenCalledWith("https://linkedin.com/in/alex");
    await until(() =>
      expect(screen.getByRole("status").textContent).toBe("LinkedIn copied"),
    );
    expect(within(el).getByText("LinkedIn copied")).toBeTruthy();
    expect(names(el)).toEqual(["Copy Phone", "Copy LinkedIn"]);
    expect(b.classList.contains("copied")).toBe(true);
    expect(document.activeElement).toBe(b);
    expect(company.value).toBe("Acme");
    expect(s.close).not.toHaveBeenCalled();
  });

  it("shows a failed copy in words and on the button", async () => {
    mount(snap(DETAILS), { copy: () => Promise.reject(new Error("no")) });
    await band();
    const b = screen.getByRole("button", { name: "Copy Phone" });
    await fireEvent.click(b);
    await until(() =>
      expect(screen.getByRole("status").textContent).toBe(
        "Couldn't copy Phone",
      ),
    );
    expect(b.classList.contains("failed")).toBe(true);
  });

  it("Edit opens Settings at the section and closes the popup", async () => {
    const s = mount(snap(DETAILS));
    await band();
    await fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    expect(s.openDetails).toHaveBeenCalledTimes(1);
    await until(() => expect(s.close).toHaveBeenCalled());
  });

  it.each([
    ["no tab yet", undefined],
    ["no value", [{ name: "Email", value: "" }]],
    ["no detail", []],
  ])("connected with %s: a line and Add", async (_, details) => {
    const s = mount(snap(details));
    const el = await band();
    expect(within(el).getByText("Save what you paste often.")).toBeTruthy();
    expect(names(el)).toEqual(["Add"]);
    await fireEvent.click(must(within(el).getByRole("button")));
    expect(s.openDetails).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["a lapsed sign-in", { error: { code: "AuthExpired", message: "x" } }],
    ["a read-only tracker", { readOnly: true }],
  ] as [string, Partial<TrackerSnapshot>][])(
    "%s: the details without Edit, and no band without values",
    async (_, over) => {
      mount(snap(DETAILS, over));
      expect(names(await band())).toEqual(["Copy Phone", "Copy LinkedIn"]);
      cleanup();
      mount(snap([], over));
      await screen.findByRole("button", { name: /^(Sign in|Open sheet)$/ });
      noBand();
    },
  );

  it("is not shown while no tracker is connected", async () => {
    mount(settingsSnap({ backend: null }));
    await screen.findByRole("button", { name: "Set up tracker" });
    noBand();
  });

  it("stays below the confirmation after an add", async () => {
    mount(snap(DETAILS));
    const el = await band();
    await fireEvent.input(screen.getByLabelText(/^Company/), {
      target: { value: "Acme" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    await screen.findByRole("button", { name: "Add another" });
    expect(names(await band())).toContain("Edit");
    expect(document.querySelector("main")?.lastElementChild).toBe(el);
  });
});
