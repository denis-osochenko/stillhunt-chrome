// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TrackerError } from "@/errors";
import { detailsWorld } from "@@/test/helpers/details-world";
import { must } from "@@/test/helpers/must";
import { renderSection } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import MyDetailsSection from "./MyDetailsSection.svelte";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const SEED = [
  ["Email", "a@b.test"],
  ["GitHub", "gh"],
  ["Phone", ""],
] as const;

function show(
  details: Parameters<typeof detailsWorld>[0] = SEED,
  over: Parameters<ReturnType<typeof detailsWorld>["snapshot"]>[0] = {},
) {
  const world = detailsWorld(details);
  renderSection(
    MyDetailsSection as never,
    { snapshot: world.snapshot(over), rpc: world.rpc },
    { snapshots: { read: world.read, subscribe: () => () => {} } },
  );
  return world;
}
const names = () =>
  screen
    .queryAllByRole("textbox", { name: "Name" })
    .map((i) => (i as HTMLInputElement).value);
const button = (name: string) => screen.getByRole("button", { name });
const status = () => screen.getByRole("status").textContent;

describe("MyDetailsSection", () => {
  it("has a heading that can take focus, and says who can read the details", () => {
    show();
    const h = screen.getByRole("heading", { name: "My details", level: 2 });
    expect(h.id).toBe("section-my-details");
    h.focus();
    expect(document.activeElement).toBe(h);
    expect(screen.getByText(/anyone you share the sheet with/)).toBeTruthy();
  });

  it("shows a row per detail, every control with its own name", () => {
    show();
    expect(names()).toEqual(["Email", "GitHub", "Phone"]);
    expect(
      (screen.getByLabelText("GitHub value") as HTMLInputElement).value,
    ).toBe("gh");
    expect(
      (screen.getByLabelText("Phone value") as HTMLInputElement).placeholder,
    ).toBe("Not set");
    expect(button("Remove GitHub")).toBeTruthy();
  });

  it("saves on leaving a field and on Enter", async () => {
    const world = show();
    const email = screen.getByLabelText("Email value");
    await fireEvent.input(email, { target: { value: "x" } });
    expect(world.changes).toEqual([]);
    await fireEvent.blur(email);
    await until(() => expect(status()).toBe("Email saved."));
    const git = screen.getByLabelText("GitHub value");
    await fireEvent.input(git, { target: { value: "y" } });
    await fireEvent.keyDown(git, { key: "Enter", isComposing: true });
    expect(world.changes).toHaveLength(1);
    await fireEvent.keyDown(git, { key: "Enter" });
    await until(() => expect(status()).toBe("GitHub saved."));
  });

  it("tabbing through a value that has line breaks in the sheet writes nothing", async () => {
    const world = show([["Address", "1 High St\nLondon"]]);
    const value = screen.getByLabelText("Address value") as HTMLInputElement;
    // An input drops line breaks: without the space the words would run together.
    expect(value.value).toBe("1 High St London");
    value.focus();
    await fireEvent.blur(value);
    expect(world.changes).toEqual([]);
    expect(status()).toBe("");
  });

  it("shows an error under its row, tied to the field", async () => {
    show();
    const name = must(screen.getAllByRole("textbox", { name: "Name" })[1]);
    await fireEvent.input(name, { target: { value: "email" } });
    await fireEvent.blur(name);
    const alert = must(
      screen.getAllByRole("alert").find((a) => a.textContent !== ""),
    );
    expect(alert.textContent).toBe("“Email” is already in the list.");
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(name.getAttribute("aria-describedby")).toBe(alert.id);
  });

  it("Add a detail puts the cursor in the new Name; its value field gets the name once saved", async () => {
    const world = show();
    await fireEvent.click(button("Add a detail"));
    await tick();
    const name = must(screen.getAllByRole("textbox", { name: "Name" })[3]);
    expect(document.activeElement).toBe(name);
    expect(screen.getByLabelText("Value")).toBeTruthy();
    await fireEvent.input(name, { target: { value: "Blog" } });
    await fireEvent.keyDown(name, { key: "Enter" });
    await until(() => expect(status()).toBe("Blog saved."));
    expect(document.activeElement).toBe(name);
    expect(screen.getByLabelText("Blog value")).toBeTruthy();
    expect(world.rows().at(-1)).toEqual(["Blog", ""]);
  });

  it("a blank new row goes when focus leaves it, but not for the buttons below or another window", async () => {
    show();
    await fireEvent.click(button("Add a detail"));
    await tick();
    const name = must(screen.getAllByRole("textbox", { name: "Name" })[3]);
    await fireEvent.blur(name, {
      relatedTarget: screen.getByLabelText("Value"),
    });
    await fireEvent.blur(name, { relatedTarget: button("Add a detail") });
    vi.spyOn(document, "hasFocus").mockReturnValueOnce(false);
    await fireEvent.blur(name);
    expect(names()).toHaveLength(4);
    await fireEvent.focusOut(button("Add a detail"), {
      relatedTarget: screen.getByLabelText("Email value"),
    });
    expect(names()).toHaveLength(3);
  });

  it("Remove moves focus to Undo; Undo brings the row back and focuses it", async () => {
    const world = show();
    button("Remove GitHub").focus();
    await fireEvent.click(button("Remove GitHub"));
    expect(names()).toEqual(["Email", "Phone"]);
    await until(() => expect(status()).toBe("GitHub removed."));
    await until(() => expect(document.activeElement).toBe(button("Undo")));
    await fireEvent.click(button("Undo"));
    expect(names()).toEqual(["Email", "GitHub", "Phone"]);
    await until(() =>
      expect((document.activeElement as HTMLInputElement).value).toBe("GitHub"),
    );
    await until(() => expect(status()).toBe("GitHub put back."));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(world.rows()).toEqual(SEED.map((r) => [...r]));
  });

  it("does not take focus from where the user went after a removal", async () => {
    show();
    await fireEvent.click(button("Remove GitHub"));
    screen.getByLabelText("Email value").focus();
    await until(() => expect(button("Undo")).toBeTruthy());
    expect(document.activeElement).toBe(screen.getByLabelText("Email value"));
  });

  it("a read-only tracker shows plain text and no control", () => {
    show(SEED, { readOnly: true });
    const section = screen.getByRole("region", { name: "My details" });
    expect(within(section).queryAllByRole("textbox")).toEqual([]);
    expect(within(section).queryAllByRole("button")).toEqual([]);
    expect(within(section).getByText("a@b.test")).toBeTruthy();
    expect(within(section).getByText("Not set")).toBeTruthy();
  });

  it("a refusal that turns the tracker view-only still shows its reason", async () => {
    const world = detailsWorld(SEED);
    world.refuse(
      new TrackerError("ReadOnly", "This spreadsheet is view-only."),
    );
    // The worker stores the view-only snapshot before it answers.
    const latest = world.snapshot({ readOnly: true, loadedAt: 2 });
    const view = renderSection(
      MyDetailsSection as never,
      { snapshot: world.snapshot(), rpc: world.rpc },
      { snapshots: { read: async () => latest, subscribe: () => () => {} } },
    );
    const field = screen.getByLabelText("Email value");
    await fireEvent.input(field, { target: { value: "x" } });
    await fireEvent.blur(field);
    await until(() => expect(world.changes).toHaveLength(1));
    await view.rerender({ snapshot: latest } as never);
    await until(() =>
      expect(status()).toBe("Could not save: This spreadsheet is view-only."),
    );
    expect(screen.queryAllByRole("textbox")).toEqual([]);
    expect(screen.queryAllByRole("button")).toEqual([]);
  });

  it("without a load of the tracker there is no list to edit", () => {
    const world = detailsWorld(null);
    renderSection(MyDetailsSection as never, {
      snapshot: settingsSnap({ schema: null }),
      rpc: world.rpc,
    });
    expect(screen.queryByRole("button")).toBeNull();
  });
});
