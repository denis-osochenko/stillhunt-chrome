// @vitest-environment happy-dom
/** The My details band in the popup (my-details HLD §7.1). */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { fakeSiteServices } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { must } from "@@/test/helpers/must";
import { until } from "@@/test/helpers/until";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(() => {
  cleanup();
});

const DETAILS = [
  { name: "Full name", value: "Ada Lovelace" },
  { name: "Email", value: "" },
  { name: "Phone", value: " +48 600 100 200 " },
];
const snap = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({ details: DETAILS, ...over });

function mount(
  s: TrackerSnapshot | null = snap(),
  over: Partial<PopupServices> = {},
) {
  let push: (s: TrackerSnapshot) => void = () => {};
  const services: PopupServices = {
    rpc: vi.fn(async () => ({ status: "done", result: null })) as never,
    snapshots: {
      read: async () => s,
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
    copyText: vi.fn(async () => {}),
    close: vi.fn(),
    ...over,
  };
  render(Popup, { props: { services } });
  return { services, push: (x: TrackerSnapshot) => push(x) };
}

const band = () => screen.findByRole("region", { name: "My details" });
const noBand = () =>
  expect(screen.queryByRole("region", { name: "My details" })).toBeNull();
const live = () => screen.getByRole("status");
const company = () => screen.findByLabelText<HTMLInputElement>(/^Company/);

describe("Popup: My details", () => {
  it("shows a button per detail with a value, in sheet order, the value as tooltip", async () => {
    mount();
    const buttons = within(await band()).getAllByRole("button", {
      name: /^Copy /,
    });
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual([
      "Copy Full name",
      "Copy Phone",
    ]);
    expect(buttons.map((b) => b.textContent?.trim())).toEqual([
      "Full name",
      "Phone",
    ]);
    expect(must(buttons[0]).title).toBe("Ada Lovelace");
  });

  it("is the last part of the popup, and focus starts on Company", async () => {
    mount();
    const region = await band();
    expect(document.querySelector("main")?.lastElementChild).toBe(region);
    const field = await company();
    await until(() => expect(document.activeElement).toBe(field));
  });

  it("puts the copy buttons after the footer in the tab order", async () => {
    mount();
    const region = await band();
    const submit = screen.getByRole("button", { name: "Add to tracker" });
    expect(
      submit.compareDocumentPosition(region) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // Document order is the tab order: nothing sets its own.
    expect(
      document.querySelector("[tabindex]:not([tabindex='-1'])"),
    ).toBeNull();
  });

  it("writes none of the details with a job", async () => {
    const { services } = mount();
    await band();
    await fireEvent.input(await company(), { target: { value: "Acme" } });
    await fireEvent.input(screen.getByLabelText(/^Title/), {
      target: { value: "Engineer" },
    });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    await until(() =>
      expect(vi.mocked(services.rpc).mock.calls.map(([m]) => m)).toContain(
        "tracker.insertRow",
      ),
    );
    const sent = JSON.stringify(vi.mocked(services.rpc).mock.calls);
    for (const d of DETAILS.filter((x) => x.value !== ""))
      expect(sent).not.toContain(d.value.trim());
  });

  it("copies the exact value and says so, the popup and the form untouched", async () => {
    const { services } = mount();
    const field = await company();
    await fireEvent.input(field, { target: { value: "Acme" } });
    const button = within(await band()).getByRole("button", {
      name: "Copy Phone",
    });
    button.focus();
    vi.mocked(services.drafts.write).mockClear();
    await fireEvent.click(button);
    expect(services.copyText).toHaveBeenCalledWith(" +48 600 100 200 ");
    await until(() => expect(live().textContent).toContain("Phone copied"));
    expect(button.classList.contains("copied")).toBe(true);
    expect(document.activeElement).toBe(button);
    expect(field.value).toBe("Acme");
    expect(services.drafts.write).not.toHaveBeenCalled();
    expect(services.close).not.toHaveBeenCalled();
    // The words in the heading row are for the eye; the region announces them.
    const visible = within(await band()).getByText("Phone copied");
    expect(visible.getAttribute("aria-hidden")).toBe("true");
    const edit = within(await band()).getByText("Edit");
    expect(edit.classList.contains("gone")).toBe(true);
  });

  it("says a copy failed", async () => {
    mount(snap(), {
      copyText: vi.fn(async () => {
        throw new Error("denied");
      }),
    });
    const button = within(await band()).getByRole("button", {
      name: "Copy Full name",
    });
    await fireEvent.click(button);
    await until(() =>
      expect(live().textContent).toContain("Couldn't copy Full name"),
    );
    expect(button.classList.contains("failed")).toBe(true);
    expect(button.classList.contains("copied")).toBe(false);
  });

  it("opens Settings at the section from Edit, and closes", async () => {
    const { services } = mount();
    await fireEvent.click(
      within(await band()).getByRole("button", { name: "Edit" }),
    );
    expect(services.openDetails).toHaveBeenCalled();
    await until(() => expect(services.close).toHaveBeenCalled());
  });

  it("offers Add when no value is filled in", async () => {
    const { services } = mount(snap({ details: null }));
    const region = await band();
    expect(region.textContent).toContain("Save what you paste often.");
    expect(within(region).queryByRole("list")).toBeNull();
    await fireEvent.click(within(region).getByRole("button", { name: "Add" }));
    expect(services.openDetails).toHaveBeenCalled();
  });

  it.each([
    [
      "a lapsed sign-in",
      { error: { code: "AuthExpired", message: "expired" } },
    ],
    ["a view-only tracker", { readOnly: true }],
  ] as const)("shows the details without Edit after %s", async (_, over) => {
    mount(snap(over));
    const region = await band();
    expect(
      within(region).getAllByRole("button", { name: /^Copy / }),
    ).toHaveLength(2);
    expect(within(region).queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("is not shown without a tracker", async () => {
    mount(snap({ backend: null, source: null }));
    await screen.findByRole("button", { name: "Set up tracker" });
    noBand();
  });

  it("asks for a load when the copy says nothing, and appears with the answer", async () => {
    const { services, push } = mount(snap({ details: undefined }));
    await company();
    expect(services.rpc).toHaveBeenCalledWith("tracker.load", undefined);
    noBand();
    push(snap());
    expect(await band()).toBeTruthy();
  });

  it("asks for no load when the copy has the details", async () => {
    const { services } = mount(snap({ details: null }));
    await band();
    expect(services.rpc).not.toHaveBeenCalledWith("tracker.load", undefined);
  });
});
