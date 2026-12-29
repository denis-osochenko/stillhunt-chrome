// @vitest-environment happy-dom
import { fireEvent, screen, within } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { must } from "@@/test/helpers/must";
import { renderSection } from "@@/test/helpers/services";
import {
  clickButton,
  doneOutcome,
  settingsSnap,
} from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import DetailsSection from "./DetailsSection.svelte";

const snap = (over: Partial<TrackerSnapshot> = {}) =>
  settingsSnap({
    details: [
      { name: "Phone", value: "+48 555" },
      { name: "GitHub", value: "gh.test/a" },
      { name: "Website", value: "" },
    ],
    ...over,
  });

function show(
  over: Partial<TrackerSnapshot> = {},
  answer: (method: string) => unknown = doneOutcome,
) {
  const rpc = vi.fn(async (...[method]: [method: string, args: unknown]) =>
    answer(method),
  );
  const view = renderSection(DetailsSection as never, {
    snapshot: snap(over),
    rpc,
  });
  return {
    ...view,
    rpc,
    changes: () =>
      rpc.mock.calls
        .filter(([m]) => m === "tracker.changeDetail")
        .map(([, a]) => a),
  };
}
const field = (name: string) =>
  screen.getByLabelText(name, { exact: true }) as HTMLInputElement;
const names = () =>
  screen.getAllByLabelText("Name", { exact: true }) as HTMLInputElement[];
const button = (name: string) => screen.getByRole("button", { name });
const type = (el: HTMLElement, value: string) =>
  fireEvent.input(el, { target: { value } });
/** Focus and leave, as the browser does it. */
async function leave(el: HTMLElement, to?: HTMLElement) {
  if (to) to.focus();
  else el.blur();
  await Promise.resolve();
}

describe("DetailsSection", () => {
  it("has a heading the address can lead to, and says who can read the details", () => {
    show();
    const heading = screen.getByRole("heading", { name: "My details" });
    expect(heading.id).toBe("my-details");
    expect(heading.tabIndex).toBe(-1);
    expect(
      screen.getByText(
        "Save what you paste often and copy it from the popup. A detail without a value stays out of the popup.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them.",
      ),
    ).toBeTruthy();
  });

  it("names every field and button after its detail", () => {
    show();
    expect(names().map((n) => n.value)).toEqual(["Phone", "GitHub", "Website"]);
    expect(field("GitHub value").value).toBe("gh.test/a");
    expect(field("Website value").placeholder).toBe("Not set");
    expect(button("Remove GitHub")).toBeTruthy();
  });

  it("saves a field on Enter", async () => {
    const { changes } = show();
    await type(field("GitHub value"), "gh.test/b");
    await fireEvent.keyDown(field("GitHub value"), {
      key: "Enter",
      isComposing: true,
    });
    expect(changes()).toEqual([]);
    await fireEvent.keyDown(field("GitHub value"), { key: "Enter" });
    expect(changes()).toEqual([
      { type: "setDetail", name: "GitHub", value: "gh.test/b" },
    ]);
    await until(() =>
      expect(screen.getByRole("status").textContent).toBe("GitHub saved."),
    );
  });

  it("saves a field when it is left, also for the other field of the row", async () => {
    const { changes } = show();
    const [name] = names();
    must(name).focus();
    await type(must(name), "Mobile");
    await leave(must(name), field("Phone value"));
    expect(changes()).toEqual([
      { type: "renameDetail", name: "Phone", to: "Mobile", value: "+48 555" },
    ]);
  });

  it("shows an error under the row, tied to the field, and keeps the text", async () => {
    const { changes } = show();
    const name = must(names()[0]);
    name.focus();
    await type(name, "github");
    await leave(name);
    const error = await screen.findByText("“GitHub” is already in the list.");
    expect(error.getAttribute("role")).toBe("alert");
    expect(name.closest("li")?.contains(error)).toBe(true);
    expect(name.getAttribute("aria-describedby")).toBe(error.id);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(name.value).toBe("github");
    expect(changes()).toEqual([]);
  });

  it("adds a row with the cursor in its Name, and drops it when it stays empty", async () => {
    const { changes } = show();
    await clickButton("Add a detail");
    await until(() => expect(names()).toHaveLength(4));
    const name = must(names()[3]);
    await until(() => expect(document.activeElement).toBe(name));
    expect(field("Value")).toBeTruthy();
    // To the Value of the same row: still the same new row.
    await leave(name, field("Value"));
    expect(names()).toHaveLength(4);
    await leave(field("Value"));
    await until(() => expect(names()).toHaveLength(3));
    expect(changes()).toEqual([]);
  });

  it("writes a new detail once it has a name", async () => {
    const { changes } = show();
    await clickButton("Add a detail");
    await until(() => expect(names()).toHaveLength(4));
    const name = must(names()[3]);
    await type(name, "Blog");
    await leave(name, field("Value"));
    expect(changes()).toEqual([{ type: "addDetail", name: "Blog", value: "" }]);
    await until(() => expect(document.activeElement).toBe(field("Blog value")));
  });

  it("removes without a question, moves the focus to Undo, and back to the row after it", async () => {
    const { rpc } = show();
    button("Remove GitHub").focus();
    await clickButton("Remove GitHub");
    await until(() =>
      expect(screen.getByRole("status").textContent).toBe("GitHub removed."),
    );
    expect(document.activeElement).toBe(button("Undo"));
    await clickButton("Undo");
    expect(names().map((n) => n.value)).toEqual(["Phone", "GitHub", "Website"]);
    expect(rpc.mock.calls.at(-1)?.[0]).toBe("tracker.undoRemoveDetail");
    await until(() =>
      expect(document.activeElement).toBe(button("Remove GitHub")),
    );
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("a refused removal gives the focus back to the row and shows the reason", async () => {
    show({}, () => ({ status: "failed", error: { code: "Forbidden" } }));
    button("Remove GitHub").focus();
    await clickButton("Remove GitHub");
    await screen.findByText(/^Could not save: Google refused/);
    expect(document.activeElement).toBe(button("Remove GitHub"));
  });

  it("removing a new empty row leaves the focus on Add a detail", async () => {
    show();
    await clickButton("Add a detail");
    await clickButton("Remove the new detail");
    await until(() =>
      expect(document.activeElement).toBe(button("Add a detail")),
    );
    expect(names()).toHaveLength(3);
  });

  it("a click on a button is not lost when leaving the field changes the list", async () => {
    show();
    await clickButton("Add a detail");
    await until(() => expect(names()).toHaveLength(4));
    const name = must(names()[3]);
    await fireEvent.pointerDown(button("Remove Phone"));
    await leave(name);
    expect(names()).toHaveLength(4);
    await fireEvent.pointerUp(button("Remove Phone"));
    await until(() => expect(names()).toHaveLength(3));
  });

  it("a click on another row's bin saves the typed text first, so Undo stays offered", async () => {
    const { changes } = show();
    const value = field("GitHub value");
    value.focus();
    await type(value, "b");
    const bin = button("Remove Website");
    await fireEvent.pointerDown(bin);
    await leave(value, bin);
    await fireEvent.pointerUp(bin);
    await fireEvent.click(bin);
    await new Promise((r) => setTimeout(r, 5));
    expect(changes()).toMatchObject([
      { type: "setDetail", name: "GitHub", value: "b" },
      { type: "removeDetail", name: "Website" },
    ]);
    expect(button("Undo")).toBeTruthy();
  });

  it("a click on the bin of the row that was typed in removes it without saving the text", async () => {
    const { changes } = show();
    const value = field("GitHub value");
    value.focus();
    await type(value, "b");
    const bin = button("Remove GitHub");
    await fireEvent.pointerDown(bin);
    await leave(value, bin);
    await fireEvent.pointerUp(bin);
    await fireEvent.click(bin);
    await new Promise((r) => setTimeout(r, 5));
    expect(changes()).toMatchObject([{ type: "removeDetail", name: "GitHub" }]);
  });

  it("saves the typed text when the section or the page goes away", async () => {
    const { changes, unmount } = show();
    await type(field("Phone value"), "1");
    await fireEvent(window, new Event("pagehide"));
    expect(changes()).toHaveLength(1);
    await type(field("GitHub value"), "b");
    unmount();
    await until(() => expect(changes()).toHaveLength(2));
  });

  it("asks before closing only while a change still waits for the one before it", async () => {
    show({}, () => new Promise(() => {}));
    const close = () => {
      const e = new Event("beforeunload", { cancelable: true });
      window.dispatchEvent(e);
      return e.defaultPrevented;
    };
    expect(close()).toBe(false);
    await type(field("Phone value"), "1");
    expect(close()).toBe(false);
    await type(field("Phone value"), "2");
    expect(close()).toBe(true);
  });

  it("a view-only tracker shows plain text and no controls", () => {
    show({ readOnly: true });
    const list = screen.getByRole("list");
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((li) => li.textContent?.replace(/\s+/g, " ").trim()),
    ).toEqual(["Phone +48 555", "GitHub gh.test/a", "Website Not set"]);
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("a view-only tracker without details says so", () => {
    show({ readOnly: true, details: [] });
    expect(screen.getByText("No details in your sheet.")).toBeTruthy();
  });

  it("before the first read of the tab there is no list and no control", () => {
    show({ details: undefined });
    expect(screen.getByText(/once your tracker has been read/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
