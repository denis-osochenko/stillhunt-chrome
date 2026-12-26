// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { renderSection } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import DetailsSection from "./DetailsSection.svelte";
import { must } from "@@/test/helpers/must";

afterEach(cleanup);

const DETAILS = [
  { name: "Phone", value: "0048" },
  { name: "GitHub", value: "" },
];

function setup(over: Partial<TrackerSnapshot> = {}, props = {}) {
  const rpc = vi.fn(async () => ({ status: "done", result: null }));
  const view = renderSection(DetailsSection as never, {
    snapshot: settingsSnap({ details: DETAILS, ...over }),
    rpc,
    ...props,
  });
  return { rpc, view };
}

const field = (name: string) =>
  screen.getByRole("textbox", { name }) as HTMLInputElement;
const names = () =>
  screen.queryAllByRole<HTMLInputElement>("textbox", { name: "Name" });
const button = (name: string) => screen.getByRole("button", { name });
const texts = (role: string) =>
  screen
    .getAllByRole(role)
    .map((e) => e.textContent?.trim())
    .filter(Boolean);
const changed = (rpc: ReturnType<typeof setup>["rpc"], change: object) =>
  expect(rpc).toHaveBeenLastCalledWith("tracker.changeDetail", {
    change,
    tracker: "sheet1",
  });

async function type(input: HTMLInputElement, value: string) {
  input.focus();
  await fireEvent.input(input, { target: { value } });
}

describe("DetailsSection", () => {
  it("describes itself and lists a Name and a Value field per detail", () => {
    setup();
    expect(screen.getByRole("region", { name: "My details" })).toBeTruthy();
    expect(screen.getByText(/A detail without a value stays out/)).toBeTruthy();
    expect(screen.getByText(/anyone you share the sheet with/)).toBeTruthy();
    expect(names().map((i) => i.value)).toEqual(["Phone", "GitHub"]);
    expect(field("Phone value").value).toBe("0048");
    expect(field("GitHub value").placeholder).toBe("Not set");
  });

  it.each([
    ["on leaving the field", (i: HTMLInputElement) => fireEvent.blur(i)],
    [
      "on Enter",
      (i: HTMLInputElement) => fireEvent.keyDown(i, { key: "Enter" }),
    ],
  ])("saves %s", async (_what, finish) => {
    const { rpc } = setup();
    await type(field("GitHub value"), "g");
    expect(rpc).not.toHaveBeenCalled();
    await finish(field("GitHub value"));
    changed(rpc, { kind: "value", name: "GitHub", value: "g" });
    await until(() => expect(texts("status")).toEqual(["GitHub saved."]));
  });

  it("adds a row with the cursor in Name, and drops it if left empty", async () => {
    const { rpc } = setup();
    await fireEvent.click(button("Add a detail"));
    await until(() => expect(document.activeElement).toBe(names()[2]));
    expect(field("Value").value).toBe("");
    button("Add a detail").focus();
    await until(() => expect(names()).toHaveLength(2));
    expect(rpc).not.toHaveBeenCalled();
  });

  it("waits for the pointer to lift before the layout moves", async () => {
    setup();
    await fireEvent.click(button("Add a detail"));
    await until(() => expect(names()).toHaveLength(3));
    await until(() => expect(document.activeElement).toBe(names()[2]));
    await fireEvent.pointerDown(document.body);
    must(names()[2]).blur();
    await new Promise((r) => setTimeout(r));
    expect(names()).toHaveLength(3);
    await fireEvent.pointerUp(document.body);
    await until(() => expect(names()).toHaveLength(2));
  });

  // A press takes focus from the row; the click comes before the held work runs.
  it("keeps the empty row when Add is pressed again, with the cursor in it", async () => {
    setup();
    await fireEvent.click(button("Add a detail"));
    await until(() => expect(document.activeElement).toBe(names()[2]));
    const add = button("Add a detail");
    await fireEvent.pointerDown(add);
    add.focus();
    await new Promise((r) => setTimeout(r));
    add.dispatchEvent(new MouseEvent("pointerup", { bubbles: true }));
    add.click();
    await new Promise((r) => setTimeout(r));
    expect(names()).toHaveLength(3);
    expect(document.activeElement).toBe(names()[2]);
  });

  it("shows a name error under the row", async () => {
    const { rpc } = setup();
    const input = must(names()[1]);
    await type(input, "phone");
    await fireEvent.blur(input);
    expect(texts("alert")).toEqual(["“Phone” is already in the list."]);
    expect(input.value).toBe("phone");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("removes with Undo, moving focus to it", async () => {
    const { rpc } = setup();
    await fireEvent.click(button("Remove GitHub"));
    changed(rpc, { kind: "remove", name: "GitHub", value: "" });
    expect(texts("status")).toEqual(["GitHub removed."]);
    await until(() => expect(document.activeElement).toBe(button("Undo")));
    await fireEvent.click(button("Undo"));
    await until(() => expect(texts("status")).toEqual(["GitHub restored."]));
    expect(names().map((i) => i.value)).toEqual(["Phone", "GitHub"]);
  });

  it("is plain text on a view-only sheet", () => {
    setup({ readOnly: true });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByText("0048")).toBeTruthy();
    expect(screen.getByText("Not set")).toBeTruthy();
    expect(screen.getAllByRole("status")).toHaveLength(2);
  });

  it("takes a later snapshot without losing what is being typed", async () => {
    const { view } = setup();
    await type(field("GitHub value"), "half");
    await view.rerender({
      snapshot: settingsSnap({
        details: [{ name: "Phone", value: "2" }, must(DETAILS[1])],
      }),
    } as never);
    expect(field("Phone value").value).toBe("2");
    expect(field("GitHub value").value).toBe("half");
  });

  it("saves what is typed when it goes away", async () => {
    const { rpc, view } = setup();
    await type(field("GitHub value"), "g");
    view.unmount();
    changed(rpc, { kind: "value", name: "GitHub", value: "g" });
  });

  it("sends what is typed for the tracker it was typed in, not the one since chosen", async () => {
    const { rpc, view } = setup();
    await type(field("GitHub value"), "g");
    await view.rerender({
      snapshot: settingsSnap({
        details: DETAILS,
        source: { name: "Other", id: "other" },
      }),
    } as never);
    view.unmount();
    changed(rpc, { kind: "value", name: "GitHub", value: "g" });
  });

  it("shows itself when asked: heading focused and scrolled to", async () => {
    const scrolled = vi.fn();
    HTMLElement.prototype.scrollIntoView = scrolled;
    const onFocused = vi.fn();
    setup({}, { focusRequested: true, onFocused });
    const heading = screen.getByRole("heading", { name: "My details" });
    await until(() => expect(onFocused).toHaveBeenCalled());
    expect(document.activeElement).toBe(heading);
    expect(scrolled).toHaveBeenCalledWith({ block: "start" });
    expect(heading.getAttribute("tabindex")).toBe("-1");
  });
});
