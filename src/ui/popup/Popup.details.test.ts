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
import { popupServices, popupSnap } from "@@/test/helpers/popup";
import { until } from "@@/test/helpers/until";
import Popup from "./Popup.svelte";
import type { PopupServices } from "./services";

afterEach(() => {
  cleanup();
});

const LINK = "https://linkedin.com/in/alex-morgan-example";
const DETAILS = [
  { name: "Full name", value: "Alex Morgan" },
  { name: "Email", value: "" },
  { name: "LinkedIn", value: LINK },
];

function mount(
  over: Partial<TrackerSnapshot> = {},
  services: Partial<PopupServices> = {},
) {
  const s = popupServices(popupSnap({ details: DETAILS, ...over }), services);
  render(Popup, { props: { services: s } });
  return s;
}

const band = () => screen.findByRole("region", { name: "My details" });
const main = () => document.querySelector("main") as HTMLElement;
const live = () => screen.getByRole("status");
const linkedIn = () => screen.findByRole("button", { name: "Copy LinkedIn" });

describe("Popup details band", () => {
  it("has a button per filled detail, in sheet order, with the value as tooltip", async () => {
    mount();
    const names = within(await band())
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-label") ?? b.textContent?.trim());
    expect(names).toEqual(["Edit", "Copy Full name", "Copy LinkedIn"]);
    const button = await linkedIn();
    expect(button.getAttribute("title")).toBe(LINK);
    expect(button.textContent?.trim()).toBe("LinkedIn");
  });

  it("is the last thing in main, after the footer, in form and added; Company has the initial focus", async () => {
    mount();
    const section = await band();
    const company = await screen.findByLabelText(/^Company/);
    expect(document.activeElement).toBe(company);
    const afterFooter = () => {
      const footer = main().querySelector(".pp-footer") as HTMLElement;
      expect(main().lastElementChild).toBe(screen.getByRole("region"));
      expect(
        footer.compareDocumentPosition(screen.getByRole("region")) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    };
    expect(main().lastElementChild).toBe(section);
    afterFooter();
    await fireEvent.input(company, { target: { value: "Acme" } });
    await fireEvent.click(
      screen.getByRole("button", { name: "Add to tracker" }),
    );
    await screen.findByRole("button", { name: "Add another" });
    afterFooter();
  });

  it("copying says so in the row and the one live region, then rests; focus stays", async () => {
    const s = mount();
    const button = await linkedIn();
    button.focus();
    vi.useFakeTimers();
    try {
      await fireEvent.click(button);
      expect(s.copy).toHaveBeenCalledWith(LINK);
      expect(live().textContent).toBe("LinkedIn copied");
      const shown = within(main()).getByText("LinkedIn copied");
      expect(shown.getAttribute("aria-hidden")).toBe("true");
      expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
      expect(button.classList.contains("copied")).toBe(true);
      expect(document.activeElement).toBe(button);
      await vi.advanceTimersByTimeAsync(2000);
      expect(live().textContent).toBe("");
      expect(screen.getByRole("button", { name: "Edit" })).toBeTruthy();
      expect(button.classList.contains("copied")).toBe(false);
      expect(s.close).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a failed copy says so and marks the button", async () => {
    mount({}, { copy: vi.fn(async () => Promise.reject(new Error("denied"))) });
    const button = await linkedIn();
    await fireEvent.click(button);
    await until(() =>
      expect(live().textContent).toBe("Couldn't copy LinkedIn"),
    );
    expect(within(main()).getByText("Couldn't copy LinkedIn")).toBeTruthy();
    expect(button.classList.contains("failed")).toBe(true);
    expect(button.classList.contains("copied")).toBe(false);
  });

  it("Edit opens the section and closes the popup", async () => {
    const s = mount();
    await fireEvent.click(await screen.findByRole("button", { name: "Edit" }));
    expect(s.openDetails).toHaveBeenCalled();
    await until(() => expect(s.close).toHaveBeenCalled());
  });

  it("with nothing filled in offers Add, which opens the section", async () => {
    const s = mount({ details: [{ name: "Email", value: "" }] });
    const section = await band();
    expect(
      within(section).getByText("Save what you paste often."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
    await fireEvent.click(within(section).getByRole("button", { name: "Add" }));
    expect(s.openDetails).toHaveBeenCalled();
    await until(() => expect(s.close).toHaveBeenCalled());
  });

  it("read-only shows the copy buttons without Edit", async () => {
    mount({ readOnly: true });
    await linkedIn();
    expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  });

  it("is absent without a tracker", async () => {
    mount({ backend: null });
    await screen.findByText("No tracker is set up yet.");
    expect(screen.queryByRole("region")).toBeNull();
  });
});
