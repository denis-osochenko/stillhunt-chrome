// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { must } from "@@/test/helpers/must";
import { renderSection } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import DetailsSection from "./DetailsSection.svelte";

afterEach(cleanup);

const d = (name: string, value = "") => ({ name, value });
const list = [d("Full name", "Alex"), d("GitHub")];

interface Sent {
  kind: string;
}

/** The section on a tracker whose worker applies every change at once. */
function show(over: Partial<TrackerSnapshot> = {}) {
  let stored = settingsSnap({ details: list, ...over });
  const sent: Sent[] = [];
  const rpc = vi.fn(async (_m: string, p: { change: Sent }) => {
    sent.push(p.change);
    const c = p.change as Sent & { name: string; value: string };
    const before = stored.details ?? [];
    stored = settingsSnap({
      loadedAt: (stored.loadedAt ?? 0) + 1,
      details:
        c.kind === "remove"
          ? before.filter((x) => x.name !== c.name)
          : c.kind === "restore"
            ? list
            : c.kind === "setValue"
              ? before.map((x) => (x.name === c.name ? d(c.name, c.value) : x))
              : before,
    });
    return { status: "done", result: null };
  });
  const view = renderSection(
    DetailsSection as never,
    { snapshot: stored, rpc },
    {
      snapshots: {
        read: vi.fn(async () => stored),
        subscribe: vi.fn(() => () => {}),
      },
    },
  );
  /** The page gets a newer copy. */
  const push = (next: Partial<TrackerSnapshot>) =>
    view.rerender({
      snapshot: settingsSnap({ details: list, loadedAt: 99, ...next }),
    } as never);
  return { sent, rpc, push };
}

const field = (name: string, at = 0) =>
  must(screen.getAllByRole<HTMLInputElement>("textbox", { name })[at]);
const names = () =>
  screen
    .getAllByRole<HTMLInputElement>("textbox", { name: "Name" })
    .map((i) => i.value);
const type = (input: HTMLInputElement, text: string) =>
  fireEvent.input(input, { target: { value: text } });
const alerts = () => screen.getAllByRole("alert").map((a) => a.textContent);
const tick = () => new Promise((r) => setTimeout(r, 0));

describe("DetailsSection", () => {
  it("shows the two paragraphs, the headings and one labelled row each", () => {
    show();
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
    expect(screen.getByRole("heading", { name: "My details" }).tabIndex).toBe(
      -1,
    );
    expect(document.querySelector("[aria-hidden='true'].columns")).toBeTruthy();
    expect(names()).toEqual(["Full name", "GitHub"]);
    expect(field("Full name value").value).toBe("Alex");
    const value = field("GitHub value");
    expect(value.placeholder).toBe("Not set");
    expect(screen.getByRole("button", { name: "Remove GitHub" })).toBeTruthy();
    expect(alerts()).toEqual(["", ""]);
  });

  it("saves on Enter, but not while composing", async () => {
    const { sent } = show();
    const value = field("GitHub value");
    value.focus();
    await type(value, "octo");
    await fireEvent.keyDown(value, { key: "Enter", isComposing: true });
    await tick();
    expect(sent).toEqual([]);
    await fireEvent.keyDown(value, { key: "Enter" });
    await until(() =>
      expect(sent).toEqual([
        { kind: "setValue", name: "GitHub", value: "octo" },
      ]),
    );
    expect(await screen.findByText("GitHub saved.")).toBeTruthy();
  });

  it("saves on leaving a field and when the window loses focus", async () => {
    const { sent } = show();
    const value = field("GitHub value");
    value.focus();
    await type(value, "a");
    await fireEvent.focusOut(value);
    await until(() => expect(sent).toHaveLength(1));
    const other = field("Full name value");
    other.focus();
    await type(other, "b");
    field("GitHub value").focus();
    await until(() => expect(sent).toHaveLength(2));
  });

  it("keeps an empty new row on window blur and drops it when left", async () => {
    show();
    await clickButton("Add a detail");
    await until(() => expect(document.activeElement).toBe(field("Name", 2)));
    expect(field("Value").value).toBe("");
    expect(
      screen.getByRole("button", { name: "Remove new detail" }),
    ).toBeTruthy();
    await fireEvent.focusOut(field("Name", 2));
    expect(names()).toHaveLength(3);
    screen.getByRole("button", { name: "Add a detail" }).focus();
    await until(() => expect(names()).toHaveLength(2));
  });

  it("asks a new row left from its remove button for a name", async () => {
    show();
    await clickButton("Add a detail");
    await until(() => expect(document.activeElement).toBe(field("Name", 2)));
    await type(field("Value"), "v");
    field("Value").focus();
    screen.getByRole("button", { name: "Remove new detail" }).focus();
    expect(alerts().at(-1)).toBe("");
    screen.getByRole("button", { name: "Add a detail" }).focus();
    await until(() => expect(alerts().at(-1)).toBe("Give this detail a name."));
  });

  it("wires an error to its field", async () => {
    show();
    const name = field("Name", 0);
    name.focus();
    await type(name, "github");
    await fireEvent.keyDown(name, { key: "Enter" });
    await until(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
    const id = must(name.getAttribute("aria-describedby"));
    expect(document.getElementById(id)?.textContent).toBe(
      "“GitHub” is already in the list.",
    );
    expect(field("Full name value").getAttribute("aria-invalid")).toBeNull();
  });

  it("says a value is too long rather than cutting it", async () => {
    const { sent } = show();
    const value = field("GitHub value");
    value.focus();
    await type(value, "x".repeat(501));
    await fireEvent.keyDown(value, { key: "Enter" });
    await screen.findByText("Keep the value to 500 characters.");
    expect(value.value).toHaveLength(501);
    expect(value.maxLength).toBe(-1);
    expect(sent).toEqual([]);
  });

  it("saves on leaving after a right click", async () => {
    const { sent } = show();
    const value = field("GitHub value");
    value.focus();
    await type(value, "a");
    await fireEvent.pointerDown(window, { button: 2 });
    field("Full name value").focus();
    await until(() => expect(sent).toHaveLength(1));
  });

  it("saves on leaving after a press that opened the context menu", async () => {
    const { sent } = show();
    const value = field("GitHub value");
    value.focus();
    await type(value, "a");
    await fireEvent.pointerDown(window, { button: 0 });
    await fireEvent.contextMenu(window);
    field("Full name value").focus();
    await until(() => expect(sent).toHaveLength(1));
  });

  it("offers no Undo once the tracker turns view-only", async () => {
    const { push } = show();
    await clickButton("Remove GitHub");
    await screen.findByRole("button", { name: "Undo" });
    await push({ readOnly: true, details: [d("Full name", "Alex")] });
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("waits for the pointer to be released before it handles leaving", async () => {
    show();
    await clickButton("Add a detail");
    await until(() => expect(document.activeElement).toBe(field("Name", 2)));
    await fireEvent.pointerDown(window);
    field("Name", 2).blur();
    await tick();
    expect(names()).toHaveLength(3);
    await fireEvent.pointerUp(window);
    expect(names()).toHaveLength(3);
    await until(() => expect(names()).toHaveLength(2));

    await clickButton("Add a detail");
    await until(() => expect(document.activeElement).toBe(field("Name", 2)));
    await fireEvent.pointerDown(window);
    field("Name", 2).blur();
    await fireEvent.pointerCancel(window);
    await until(() => expect(names()).toHaveLength(2));
  });

  /** A mouse click as the browser reports it: the field loses focus while the button is down. */
  async function press(target: HTMLElement, from: HTMLElement) {
    await fireEvent.pointerDown(target);
    from.blur();
    await fireEvent.pointerUp(target);
    await fireEvent.click(target);
  }

  it("saves an edited field before a click removes another detail, and keeps Undo", async () => {
    const { sent } = show();
    const value = field("Full name value");
    value.focus();
    await type(value, "Alexandra");
    await press(screen.getByRole("button", { name: "Remove GitHub" }), value);
    await until(() => expect(sent).toHaveLength(2));
    expect(sent).toEqual([
      { kind: "setValue", name: "Full name", value: "Alexandra" },
      { kind: "remove", name: "GitHub" },
    ]);
    await screen.findByText("GitHub removed.");
    await tick();
    expect(sent).toHaveLength(2);
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("saves an edited field before a click removes that same detail", async () => {
    const { sent } = show();
    const value = field("GitHub value");
    value.focus();
    await type(value, "octo");
    await press(screen.getByRole("button", { name: "Remove GitHub" }), value);
    await until(() =>
      expect(sent).toEqual([
        { kind: "setValue", name: "GitHub", value: "octo" },
        { kind: "remove", name: "GitHub" },
      ]),
    );
    expect(await screen.findByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("writes nothing when a click removes the new row being typed", async () => {
    const { sent } = show();
    await clickButton("Add a detail");
    await until(() => expect(document.activeElement).toBe(field("Name", 2)));
    await type(field("Name", 2), "Portfolio");
    await press(
      screen.getByRole("button", { name: "Remove new detail" }),
      field("Name", 2),
    );
    await tick();
    expect(names()).toEqual(["Full name", "GitHub"]);
    expect(sent).toEqual([]);
  });

  it("moves focus to Undo after a removal and to the remove button after Undo", async () => {
    show();
    const remove = screen.getByRole("button", { name: "Remove GitHub" });
    remove.focus();
    await fireEvent.click(remove);
    expect(names()).toEqual(["Full name"]);
    const undo = await screen.findByRole("button", { name: "Undo" });
    await until(() => expect(document.activeElement).toBe(undo));
    expect(screen.getByText("GitHub removed.")).toBeTruthy();
    expect(undo.closest("[role='status']")).toBeNull();
    await fireEvent.click(undo);
    await until(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Remove GitHub" }),
      ),
    );
    expect(screen.getByText("GitHub is back in the list.")).toBeTruthy();
  });

  it("leaves focus where the user moved it during a removal", async () => {
    show();
    await clickButton("Remove GitHub");
    field("Name", 0).focus();
    await screen.findByRole("button", { name: "Undo" });
    await tick();
    expect(document.activeElement).toBe(field("Name", 0));
  });

  it("shows a view-only tracker as text without any control", () => {
    show({ readOnly: true });
    expect(screen.queryAllByRole("textbox")).toEqual([]);
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(
      [...document.querySelectorAll("dt, dd")].map((e) =>
        e.textContent?.trim(),
      ),
    ).toEqual(["Full name", "Alex", "GitHub", "Not set"]);
    expect(screen.getByText("Not set").className).toContain("muted");
    expect(screen.getByRole("status")).toBeTruthy();
  });

  it("shows the sheet's text, not typed text, once the tracker turns view-only", async () => {
    const { push } = show();
    await type(field("GitHub value"), "typed");
    await push({ readOnly: true });
    const shown = [...document.querySelectorAll("dt, dd")];
    expect(shown.map((e) => e.textContent?.trim())).toEqual([
      "Full name",
      "Alex",
      "GitHub",
      "Not set",
    ]);
  });

  it("says the details are still to come for a copy without them", async () => {
    const rpc = vi.fn(async () => settingsSnap({ details: list, loadedAt: 2 }));
    renderSection(DetailsSection as never, {
      snapshot: settingsSnap(),
      rpc,
    });
    expect(
      screen.getByText("Your details appear here once the tracker has loaded."),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Add a detail" })).toBeNull();
    expect(rpc).toHaveBeenCalledWith("tracker.refresh", undefined);
    expect(await screen.findByDisplayValue("Alex")).toBeTruthy();
  });
});
