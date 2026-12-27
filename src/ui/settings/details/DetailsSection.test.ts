// @vitest-environment happy-dom
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it, vi } from "vitest";
import { must } from "@@/test/helpers/must";
import { fakeServices, renderSection } from "@@/test/helpers/services";
import {
  clickButton,
  doneOutcome,
  settingsSnap,
} from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import { SERVICES_KEY } from "@/ui/shared/services";
import DetailsSection from "./DetailsSection.svelte";

const details = [
  { name: "Phone", value: "+48" },
  { name: "GitHub", value: "" },
];

function show(over = {}, rpc = vi.fn(async () => doneOutcome())) {
  const snapshot = settingsSnap({ details, ...over });
  const view = renderSection(DetailsSection, { snapshot, rpc });
  return { rpc, view, snapshot };
}

const field = (name: string) => screen.getByLabelText<HTMLInputElement>(name);
const nameField = (i: number) =>
  must(screen.getAllByLabelText<HTMLInputElement>("Name")[i]);

async function type(input: HTMLInputElement, text: string) {
  input.focus();
  await fireEvent.input(input, { target: { value: text } });
}
const enter = (input: HTMLInputElement) =>
  fireEvent.keyDown(input, { key: "Enter" });

describe("DetailsSection", () => {
  it("shows the heading, both paragraphs and a named row per detail", () => {
    show();
    const heading = screen.getByRole("heading", { name: "My details" });
    expect(heading.id).toBe("section-my-details");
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
    expect(nameField(0).value).toBe("Phone");
    expect(nameField(0).maxLength).toBe(40);
    expect(field("Phone value").value).toBe("+48");
    expect(field("Phone value").maxLength).toBe(500);
    expect(field("GitHub value").placeholder).toBe("Not set");
    expect(screen.getByRole("button", { name: "Remove GitHub" })).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("");
    expect(screen.getByRole("alert").textContent).toBe("");
  });

  it("saves on Enter and on leaving, but not when the window loses focus", async () => {
    const { rpc } = show();
    const value = field("GitHub value");
    await type(value, " gh ");
    await fireEvent.blur(value);
    expect(rpc).not.toHaveBeenCalled();
    await enter(value);
    expect(rpc).toHaveBeenCalledWith("tracker.changeDetails", {
      change: expect.objectContaining({
        kind: "setValue",
        name: "GitHub",
        value: "gh",
      }),
    });
    expect(value.value).toBe("gh");
    await until(() =>
      expect(screen.getByRole("status").textContent).toBe("GitHub saved."),
    );
    await type(value, "other");
    value.blur();
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("shows a name error under the row, tied to its field", async () => {
    const { rpc } = show();
    await type(nameField(1), "phone");
    nameField(1).blur();
    await tick();
    const message = screen.getByText("“Phone” is already in the list.");
    expect(message.getAttribute("role")).toBe("alert");
    expect(nameField(1).getAttribute("aria-invalid")).toBe("true");
    expect(nameField(1).getAttribute("aria-describedby")).toBe(message.id);
    expect(nameField(1).value).toBe("phone");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("adds a row, focuses its Name and drops it when left empty", async () => {
    show();
    await clickButton("Add a detail");
    await until(() => expect(document.activeElement).toBe(nameField(2)));
    expect(field("Value")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Remove new detail" }),
    ).toBeTruthy();
    await clickButton("Add a detail");
    expect(screen.getAllByLabelText("Name")).toHaveLength(3);
    field("Value").focus();
    await tick();
    expect(screen.getAllByLabelText("Name")).toHaveLength(3);
    field("Phone value").focus();
    await tick();
    expect(screen.getAllByLabelText("Name")).toHaveLength(2);
  });

  it("asks for a name when a new row with a value is left", async () => {
    const { rpc } = show();
    await clickButton("Add a detail");
    await until(() => expect(document.activeElement).toBe(nameField(2)));
    await type(field("Value"), "x");
    field("Phone value").focus();
    await tick();
    expect(screen.getByText("Give this detail a name.")).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("moves focus to Undo after a removal and to the Name after Undo", async () => {
    const { rpc } = show();
    await clickButton("Remove GitHub");
    const undo = screen.getByRole("button", { name: "Undo" });
    await until(() => expect(document.activeElement).toBe(undo));
    expect(screen.getByRole("status").textContent).toBe("GitHub removed.");
    expect(screen.queryByLabelText("GitHub value")).toBeNull();
    await fireEvent.click(undo);
    await until(() => expect(document.activeElement).toBe(nameField(1)));
    expect(nameField(1).value).toBe("GitHub");
    await until(() =>
      expect(screen.getByRole("status").textContent).toBe("GitHub is back."),
    );
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("sends the field being edited when the page is hidden", async () => {
    const { rpc } = show();
    await type(field("Phone value"), "1");
    await fireEvent(window, new Event("pagehide"));
    expect(rpc).toHaveBeenCalledWith("tracker.changeDetails", {
      change: expect.objectContaining({
        kind: "setValue",
        name: "Phone",
        value: "1",
      }),
    });
  });

  it("shows plain text and no controls on a view-only tracker", () => {
    show({ readOnly: true });
    const rows = screen.getAllByRole("listitem");
    expect(rows).toHaveLength(2);
    expect(within(must(rows[1])).getByText("Not set")).toBeTruthy();
    expect(within(must(rows[0])).getByText("+48")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("says when the details have not been read yet", () => {
    show({ details: undefined });
    expect(
      screen.getByText(
        "Your details show here after the next read of your sheet.",
      ),
    ).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText("Name")).toBeNull();
  });

  it("has only the Add button for an empty list", () => {
    show({ details: [] });
    expect(screen.queryByText("Name")).toBeNull();
    expect(screen.getByRole("button", { name: "Add a detail" })).toBeTruthy();
  });

  it("follows a new snapshot without remounting the input in use", async () => {
    const { view, snapshot } = show();
    const value = field("GitHub value");
    await type(value, "typed");
    const next = {
      ...snapshot,
      details: [{ name: "Email", value: "e" }, ...details],
    };
    await view.rerender({ snapshot: next } as never);
    expect(field("GitHub value")).toBe(value);
    expect(value.value).toBe("typed");
    expect(document.activeElement).toBe(value);
    expect(field("Email value").value).toBe("e");
  });

  it("keeps focus in the section when a removal is refused and Undo goes away", async () => {
    let refuse: (answer: unknown) => void = () => {};
    const rpc = vi.fn(() => new Promise((r) => (refuse = r)));
    show({}, rpc as never);
    await clickButton("Remove GitHub");
    const undo = screen.getByRole("button", { name: "Undo" });
    await until(() => expect(document.activeElement).toBe(undo));
    refuse({ status: "failed", error: { code: "Forbidden", message: "no" } });
    await until(() => expect(screen.queryByText("Undo")).toBeNull());
    await until(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Add a detail" }),
      ),
    );
    expect(field("GitHub value")).toBeTruthy();
  });

  it("keeps the Undo offer and unfinished text while the page shows the board", async () => {
    const rpc = vi.fn(async () => doneOutcome());
    const services = fakeServices({ rpc: rpc as never });
    const section = () =>
      render(
        DetailsSection as never,
        {
          props: { snapshot: settingsSnap({ details }) },
          context: new Map([[SERVICES_KEY, services]]),
        } as never,
      );
    const view = section();
    await clickButton("Add a detail");
    await until(() => expect(document.activeElement).toBe(nameField(2)));
    await type(field("Value"), "typed");
    await clickButton("Remove GitHub");
    view.unmount();
    section();
    expect(field("Value").value).toBe("typed");
    expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("keeps focus in the section when the row in use is gone from the sheet", async () => {
    const { view, snapshot } = show();
    field("GitHub value").focus();
    await view.rerender({
      snapshot: { ...snapshot, details: details.slice(0, 1) },
    } as never);
    await until(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Add a detail" }),
      ),
    );
  });
});
