// @vitest-environment happy-dom
/** The My details section of Settings (my-details HLD §7.2). */
import { cleanup, fireEvent, screen, within } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { renderSection } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { SEED_DETAIL_NAMES } from "@/tracker/details";
import { must } from "@@/test/helpers/must";
import { until } from "@@/test/helpers/until";
import DetailsSection from "./DetailsSection.svelte";

afterEach(() => cleanup());

const DETAILS = [
  { name: "GitHub", value: "gh/ada" },
  { name: "Email", value: "" },
];
const snap = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({ details: DETAILS, ...over });

function mount(s = snap(), answer: unknown = { status: "done", result: null }) {
  const rpc = vi.fn(async () => answer);
  const view = renderSection(DetailsSection, { snapshot: s, rpc });
  /** The helper erases the props type, so a new snapshot goes in through here. */
  const show = (snapshot: TrackerSnapshot) =>
    view.rerender({ snapshot } as never);
  return { rpc, show };
}

const field = (name: string) =>
  screen.getByRole<HTMLInputElement>("textbox", { name });
const button = (name: string) => screen.getByRole("button", { name });
const line = () => screen.getByRole("status");
const focused = (el: () => Element) =>
  until(() => expect(document.activeElement).toBe(el()));
async function type(el: HTMLInputElement, text: string) {
  el.focus();
  await fireEvent.input(el, { target: { value: text } });
}
const names = () =>
  screen
    .getAllByRole<HTMLInputElement>("textbox", { name: "Name" })
    .map((e) => e.value);

describe("DetailsSection", () => {
  it("has the heading a script can focus, and says where the details are kept", () => {
    mount();
    const heading = screen.getByRole("heading", { name: "My details" });
    expect(heading.id).toBe("section-my-details");
    expect(heading.getAttribute("tabindex")).toBe("-1");
    const region = screen.getByRole("region", { name: "My details" });
    expect(region.textContent).toContain(
      "Save what you paste often and copy it from the popup. A detail without a value stays out of the popup.",
    );
    expect(region.textContent).toContain(
      "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them.",
    );
  });

  it("lists a row per detail with named fields, limits and the placeholder", () => {
    mount();
    expect(names()).toEqual(["GitHub", "Email"]);
    expect(field("GitHub value").value).toBe("gh/ada");
    expect(field("Email value").placeholder).toBe("Not set");
    expect(field("GitHub value").maxLength).toBe(500);
    expect(
      screen.getAllByRole<HTMLInputElement>("textbox", { name: "Name" })[0]
        ?.maxLength,
    ).toBe(40);
    expect(button("Remove GitHub")).toBeTruthy();
  });

  it("shows the predefined names without a tab, and nothing but Add on an emptied one", () => {
    mount(snap({ details: null }));
    expect(names()).toEqual([...SEED_DETAIL_NAMES]);
    cleanup();
    mount(snap({ details: [] }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(button("Add a detail")).toBeTruthy();
  });

  it("saves a field when it is left, and on Enter outside composition", async () => {
    const { rpc } = mount();
    const value = field("GitHub value");
    await type(value, "one");
    await fireEvent.keyDown(value, { key: "Enter", isComposing: true });
    expect(rpc).not.toHaveBeenCalled();
    await fireEvent.keyDown(value, { key: "Enter" });
    await until(() => expect(line().textContent).toContain("GitHub saved."));
    await fireEvent.blur(value);
    expect(rpc).toHaveBeenCalledTimes(1);
    await type(value, "two");
    await fireEvent.blur(value);
    await until(() => expect(rpc).toHaveBeenCalledTimes(2));
  });

  it("shows an error under the row, linked to the field it is about", async () => {
    mount();
    const name = must(
      screen.getAllByRole<HTMLInputElement>("textbox", { name: "Name" })[0],
    );
    await type(name, "Email");
    await fireEvent.blur(name);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe("“Email” is already in the list.");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(name.getAttribute("aria-describedby")).toBe(alert.id);
    expect(field("GitHub value").hasAttribute("aria-invalid")).toBe(false);
  });

  it("appends a row with the cursor in its Name, and drops it when left empty", async () => {
    const { rpc } = mount();
    await fireEvent.click(button("Add a detail"));
    const name = () =>
      must(
        screen.getAllByRole<HTMLInputElement>("textbox", { name: "Name" })[2],
      );
    await focused(name);
    expect(field("Value").value).toBe("");
    expect(button("Remove")).toBeTruthy();
    // From Name to Value is not leaving the row.
    field("Value").focus();
    expect(names()).toHaveLength(3);
    field("GitHub value").focus();
    await until(() => expect(names()).toHaveLength(2));
    expect(rpc).not.toHaveBeenCalled();
  });

  it("removes a new row without a write, focus to Add a detail", async () => {
    const { rpc } = mount();
    await fireEvent.click(button("Add a detail"));
    await type(field("Value"), "x");
    button("Remove").focus();
    await fireEvent.click(button("Remove"));
    expect(names()).toHaveLength(2);
    await focused(() => button("Add a detail"));
    expect(rpc).not.toHaveBeenCalled();
  });

  it("moves focus to Undo after a removal, then to the name put back", async () => {
    const { rpc } = mount();
    button("Remove GitHub").focus();
    await fireEvent.click(button("Remove GitHub"));
    await focused(() => button("Undo"));
    expect(line().textContent).toContain("GitHub removed.");
    expect(names()).toEqual(["Email"]);
    await fireEvent.click(button("Undo"));
    await until(() => expect(line().textContent).toContain("GitHub put back."));
    await focused(() =>
      must(screen.getAllByRole("textbox", { name: "Name" })[0]),
    );
    expect(names()).toEqual(["GitHub", "Email"]);
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("puts focus back on the remove button of a removal that failed", async () => {
    mount(snap(), {
      status: "failed",
      error: { code: "Forbidden", message: "no" },
    });
    button("Remove GitHub").focus();
    await fireEvent.click(button("Remove GitHub"));
    await focused(() => button("Remove GitHub"));
    expect(line().textContent).toContain("Could not save");
  });

  it("is plain text on a tracker that cannot be written, the line kept", async () => {
    const { show } = mount(snap({ readOnly: true }));
    const region = screen.getByRole("region", { name: "My details" });
    expect(within(region).queryByRole("textbox")).toBeNull();
    expect(within(region).queryByRole("button")).toBeNull();
    expect(
      [...region.querySelectorAll("dt, dd")].map((e) => e.textContent),
    ).toEqual(["GitHub", "gh/ada", "Email", "Not set"]);
    await show(
      snap({
        readOnly: true,
        failed: [
          {
            id: "f1",
            type: "changeDetails",
            key: "github",
            company: "GitHub",
            error: { code: "ReadOnly", message: "View only." },
            at: 1,
          },
        ],
      }),
    );
    expect(line().textContent).toContain(
      "A change to GitHub couldn't be saved: View only.",
    );
  });

  it("shows what the sheet has, not the refused text, once view-only", async () => {
    const { show } = mount(snap(), {
      status: "failed",
      error: { code: "ReadOnly", message: "View only." },
    });
    const value = field("GitHub value");
    await type(value, "gh/unsaved");
    await fireEvent.blur(value);
    await until(() => expect(line().textContent).toContain("Could not save"));
    await fireEvent.click(button("Add a detail"));
    await type(field("Value"), "never written");
    await show(snap({ readOnly: true }));
    const region = screen.getByRole("region", { name: "My details" });
    expect(
      [...region.querySelectorAll("dt, dd")].map((e) => e.textContent),
    ).toEqual(["GitHub", "gh/ada", "Email", "Not set"]);
  });

  it("offers no Undo once the tracker is view-only", async () => {
    const { show } = mount();
    await fireEvent.click(button("Remove GitHub"));
    await until(() => expect(button("Undo")).toBeTruthy());
    await show(snap({ readOnly: true }));
    const region = screen.getByRole("region", { name: "My details" });
    expect(within(region).queryByRole("button")).toBeNull();
  });

  it("keeps focus on Undo after an Undo that failed", async () => {
    const { rpc } = mount();
    button("Remove GitHub").focus();
    await fireEvent.click(button("Remove GitHub"));
    await focused(() => button("Undo"));
    rpc.mockResolvedValueOnce({
      status: "failed",
      error: { code: "Forbidden", message: "no" },
    });
    await fireEvent.click(button("Undo"));
    await until(() => expect(line().textContent).toContain("Could not save"));
    await focused(() => button("Undo"));
  });

  it("waits for the tracker to be read", () => {
    mount(snap({ details: undefined }));
    const region = screen.getByRole("region", { name: "My details" });
    expect(region.textContent).toContain(
      "Your details show once the tracker has been read.",
    );
    expect(within(region).queryByRole("button")).toBeNull();
    expect(within(region).queryByRole("textbox")).toBeNull();
  });
});
