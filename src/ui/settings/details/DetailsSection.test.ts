// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { Detail, DetailChange } from "@/tracker/details";
import { must } from "@@/test/helpers/must";
import { renderSection } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import DetailsSection from "./DetailsSection.svelte";

afterEach(cleanup);

const DETAILS: Detail[] = [
  { name: "Email", value: "ada@example.com" },
  { name: "GitHub", value: "https://github.com/ada" },
  { name: "Website", value: "" },
];
const done = (result: unknown = null): WriteOutcome => ({
  status: "done",
  result,
});

function mount(
  over: Parameters<typeof settingsSnap>[0] = {},
  outcomes: WriteOutcome[] = [],
) {
  const rpc = vi.fn(
    async (): Promise<WriteOutcome> => outcomes.shift() ?? done(),
  );
  const snapshot = settingsSnap({ details: DETAILS, ...over });
  const view = renderSection(DetailsSection as never, {
    snapshot,
    headingId: "section-my-details",
    rpc,
  });
  return {
    rpc,
    changes: (): DetailChange[] =>
      (rpc.mock.calls as unknown as [string, { change: DetailChange }][]).map(
        (c) => c[1].change,
      ),
    push: (next: Parameters<typeof settingsSnap>[0]) =>
      view.rerender({
        snapshot: settingsSnap({ details: DETAILS, ...next }),
        headingId: "section-my-details",
      } as never),
  };
}

const names = () =>
  (screen.queryAllByLabelText("Name") as HTMLInputElement[]).map(
    (i) => i.value,
  );
const nameOf = (name: string) =>
  must(
    (screen.getAllByLabelText("Name") as HTMLInputElement[]).find(
      (i) => i.value === name,
    ),
  );
const valueOf = (name: string) =>
  screen.getByLabelText(`${name} value`) as HTMLInputElement;
const status = () => screen.getByRole("status").textContent;
const alerts = () =>
  screen
    .getAllByRole("alert")
    .map((a) => a.textContent)
    .filter((t) => t !== "");

async function type(input: HTMLInputElement, text: string): Promise<void> {
  input.focus();
  await fireEvent.input(input, { target: { value: text } });
}

describe("DetailsSection", () => {
  it("has the heading and both paragraphs of the description", () => {
    mount();
    const heading = screen.getByRole("heading", { name: "My details" });
    expect(heading.id).toBe("section-my-details");
    expect(heading.getAttribute("tabindex")).toBe("-1");
    const text = document.querySelector("section")?.textContent ?? "";
    expect(text).toContain(
      "Save what you paste often and copy it from the popup. A detail without a value stays out of the popup.",
    );
    expect(text).toContain(
      "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them.",
    );
  });
  it("lists one row per detail in sheet order, each field with its own name", () => {
    mount();
    expect(names()).toEqual(["Email", "GitHub", "Website"]);
    expect(valueOf("GitHub").value).toBe("https://github.com/ada");
    expect(valueOf("Website").value).toBe("");
    expect(valueOf("Website").placeholder).toBe("Not set");
    for (const d of DETAILS)
      expect(
        screen.getByRole("button", { name: `Remove ${d.name}` }),
      ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a detail" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(status()).toBe("");
  });
  it("shows one pair of column headings above the list", () => {
    mount();
    const heads = must(document.querySelector(".heads"));
    expect([...heads.children].map((c) => c.textContent)).toEqual([
      "Name",
      "Value",
    ]);
  });
  it("shows the predefined names for a tracker without the tab, and writes nothing", () => {
    const { rpc } = mount({ details: undefined });
    expect(names()).toEqual([
      "Full name",
      "Email",
      "Phone",
      "LinkedIn",
      "GitHub",
      "Website",
    ]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("saves a changed value when the field is left", async () => {
    const { changes } = mount();
    await type(valueOf("Website"), "https://ada.dev");
    await fireEvent.blur(valueOf("Website"));
    await until(() => expect(status()).toBe("Website saved."));
    expect(changes()).toEqual([
      { kind: "value", name: "Website", value: "https://ada.dev" },
    ]);
  });
  it("saves on Enter and keeps focus in the field", async () => {
    const { changes } = mount();
    const field = valueOf("GitHub");
    await type(field, "https://github.com/lovelace");
    await fireEvent.keyDown(field, { key: "Enter" });
    await until(() => expect(status()).toBe("GitHub saved."));
    expect(changes()).toHaveLength(1);
    expect(document.activeElement).toBe(field);
  });
  it("does not save on other keys, or while text is being composed", async () => {
    const { rpc } = mount();
    const field = valueOf("GitHub");
    await type(field, "x");
    await fireEvent.keyDown(field, { key: "a" });
    await fireEvent.keyDown(field, { key: "Enter", isComposing: true });
    await Promise.resolve();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("writes nothing when a field is left unchanged", async () => {
    const { rpc } = mount();
    valueOf("GitHub").focus();
    await fireEvent.blur(valueOf("GitHub"));
    await Promise.resolve();
    expect(rpc).not.toHaveBeenCalled();
    expect(status()).toBe("");
  });
  it("renames a detail, and its fields take the new name", async () => {
    const { changes } = mount();
    const field = nameOf("GitHub");
    await type(field, "Code");
    await fireEvent.blur(field);
    await until(() => expect(status()).toBe("Code saved."));
    expect(changes()).toEqual([{ kind: "rename", name: "GitHub", to: "Code" }]);
    expect(valueOf("Code").value).toBe("https://github.com/ada");
    expect(screen.getByRole("button", { name: "Remove Code" })).toBeTruthy();
  });

  it("refuses an empty name under the row and keeps the typed text", async () => {
    const { rpc } = mount();
    const field = nameOf("GitHub");
    await type(field, "");
    await fireEvent.blur(field);
    await until(() => expect(alerts()).toEqual(["Give this detail a name."]));
    expect(rpc).not.toHaveBeenCalled();
    expect(field.value).toBe("");
    expect(field.getAttribute("aria-invalid")).toBe("true");
    const described = must(field.getAttribute("aria-describedby"));
    expect(document.getElementById(described)?.textContent).toBe(
      "Give this detail a name.",
    );
    // The value field keeps the name the sheet has.
    expect(valueOf("GitHub")).toBeTruthy();
  });
  it("refuses a name already in the list, ignoring case and spaces", async () => {
    const { rpc } = mount();
    const field = nameOf("GitHub");
    await type(field, " email ");
    await fireEvent.blur(field);
    await until(() =>
      expect(alerts()).toEqual(["“email” is already in the list."]),
    );
    expect(rpc).not.toHaveBeenCalled();
    expect(field.value).toBe(" email ");
  });

  it("Add a detail appends an empty row with the cursor in its Name", async () => {
    const { rpc } = mount();
    await fireEvent.click(screen.getByRole("button", { name: "Add a detail" }));
    await until(() => expect(names()).toHaveLength(4));
    const name = must(
      (screen.getAllByLabelText("Name") as HTMLInputElement[]).at(-1),
    );
    expect(document.activeElement).toBe(name);
    expect(screen.getByLabelText("Value")).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("writes a new row once it has a name, then its value", async () => {
    const { changes } = mount();
    await fireEvent.click(screen.getByRole("button", { name: "Add a detail" }));
    await until(() => expect(names()).toHaveLength(4));
    const name = nameOf("");
    const value = screen.getByLabelText("Value") as HTMLInputElement;
    await type(name, "Portfolio");
    await fireEvent.blur(name, { relatedTarget: value });
    await until(() => expect(status()).toBe("Portfolio saved."));
    const named = valueOf("Portfolio");
    await type(named, "https://ada.dev");
    await fireEvent.blur(named);
    await until(() => expect(changes()).toHaveLength(2));
    expect(changes()).toEqual([
      { kind: "add", name: "Portfolio", value: "" },
      { kind: "value", name: "Portfolio", value: "https://ada.dev" },
    ]);
  });
  it("a new row left without a name and a value disappears", async () => {
    const { rpc } = mount();
    await fireEvent.click(screen.getByRole("button", { name: "Add a detail" }));
    await until(() => expect(names()).toHaveLength(4));
    const name = nameOf("");
    // Moving to the row's own Value field is not leaving it.
    await fireEvent.blur(name, {
      relatedTarget: screen.getByLabelText("Value"),
    });
    await Promise.resolve();
    expect(names()).toHaveLength(4);
    await fireEvent.blur(screen.getByLabelText("Value"), {
      relatedTarget: screen.getByRole("button", { name: "Add a detail" }),
    });
    await until(() => expect(names()).toHaveLength(3));
    expect(rpc).not.toHaveBeenCalled();
    expect(alerts()).toEqual([]);
  });

  it("a new row left by keyboard goes through its Remove button: left empty it disappears", async () => {
    const { rpc } = mount();
    const addButton = screen.getByRole("button", { name: "Add a detail" });
    await fireEvent.click(addButton);
    await until(() => expect(names()).toHaveLength(4));
    const value = screen.getByLabelText("Value");
    const removeNew = screen.getByRole("button", { name: "Remove new detail" });
    // Tab from Value lands on the row's Remove, the next Tab leaves the row.
    await fireEvent.blur(value, { relatedTarget: removeNew });
    await Promise.resolve();
    expect(names()).toHaveLength(4);
    await fireEvent.blur(removeNew, { relatedTarget: addButton });
    await until(() => expect(names()).toHaveLength(3));
    expect(rpc).not.toHaveBeenCalled();
  });
  it("a new row left by keyboard with a value and no name says that it needs a name", async () => {
    const { rpc } = mount();
    const addButton = screen.getByRole("button", { name: "Add a detail" });
    await fireEvent.click(addButton);
    await until(() => expect(names()).toHaveLength(4));
    const value = screen.getByLabelText<HTMLInputElement>("Value");
    const removeNew = screen.getByRole("button", { name: "Remove new detail" });
    await type(value, "https://typed");
    await fireEvent.blur(value, { relatedTarget: removeNew });
    await Promise.resolve();
    expect(alerts()).toEqual([]);
    await fireEvent.blur(removeNew, { relatedTarget: addButton });
    await until(() => expect(alerts()).toEqual(["Give this detail a name."]));
    expect(names()).toHaveLength(4);
    expect(rpc).not.toHaveBeenCalled();
    // Shift+Tab from Remove back to Value stays in the row and says nothing more.
    await fireEvent.blur(removeNew, { relatedTarget: value });
    expect(names()).toHaveLength(4);
  });

  it("Remove takes the detail out at once and moves focus to Undo", async () => {
    const removed = { row: 2, cells: ["GitHub", "https://github.com/ada"] };
    const { changes } = mount({}, [done(removed)]);
    await fireEvent.click(
      screen.getByRole("button", { name: "Remove GitHub" }),
    );
    await until(() => expect(status()).toBe("GitHub removed."));
    expect(names()).toEqual(["Email", "Website"]);
    const undo = await screen.findByRole("button", { name: "Undo" });
    await until(() => expect(document.activeElement).toBe(undo));
    expect(changes()).toEqual([{ kind: "remove", name: "GitHub" }]);
  });
  it("Undo puts the detail back in its place, with focus in its Name", async () => {
    const removed = { row: 2, cells: ["GitHub", "https://github.com/ada"] };
    const { changes } = mount({}, [done(removed)]);
    await fireEvent.click(
      screen.getByRole("button", { name: "Remove GitHub" }),
    );
    await fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await until(() => expect(names()).toEqual(["Email", "GitHub", "Website"]));
    expect(changes()[1]).toEqual({ kind: "restore", ...removed });
    expect(valueOf("GitHub").value).toBe("https://github.com/ada");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    await until(() => expect(document.activeElement).toBe(nameOf("GitHub")));
  });
  it("moves focus to Add a detail when a removal offers no Undo", async () => {
    mount({}, [
      {
        status: "queued",
        id: "w1",
        error: { code: "Offline", message: "fetch failed" },
      },
    ]);
    await fireEvent.click(
      screen.getByRole("button", { name: "Remove GitHub" }),
    );
    await until(() => expect(status()).toMatch(/^Not saved yet/));
    expect(status()).toMatch(
      /It will be saved when the tracker is reachable again\.$/,
    );
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    await until(() =>
      expect(document.activeElement).toBe(
        screen.getByRole("button", { name: "Add a detail" }),
      ),
    );
  });

  it("says when the detail is no longer in the sheet, and shows the current list", async () => {
    const { push } = mount({}, [
      {
        status: "failed",
        error: {
          code: "RowNotFound",
          message: "“GitHub” is no longer in your sheet.",
        },
      },
    ]);
    await type(valueOf("GitHub"), "typed");
    await fireEvent.blur(valueOf("GitHub"));
    await until(() =>
      expect(status()).toBe("“GitHub” is no longer in your sheet."),
    );
    await push({ details: DETAILS.filter((d) => d.name !== "GitHub") });
    expect(names()).toEqual(["Email", "Website"]);
    expect(status()).toBe("“GitHub” is no longer in your sheet.");
  });
  it("shows the reason of a write Google refuses", async () => {
    mount({}, [
      { status: "failed", error: { code: "Forbidden", message: "403" } },
    ]);
    await type(valueOf("GitHub"), "typed");
    await fireEvent.blur(valueOf("GitHub"));
    await until(() =>
      expect(status()).toMatch(/^Could not save: Google refused access/),
    );
    expect(valueOf("GitHub").value).toBe("typed");
  });
  it("reports a refusal that turns the tracker view-only, after the fields are gone", async () => {
    // Google refuses the write because the file became view-only: the worker says so and publishes a read-only copy.
    const m = mount({}, [
      {
        status: "failed",
        error: {
          code: "ReadOnly",
          message:
            "This spreadsheet is view-only. Ask its owner for edit access.",
        },
      },
    ]);
    await type(valueOf("GitHub"), "typed");
    await fireEvent.blur(valueOf("GitHub"));
    await until(() => expect(status()).toMatch(/^Could not save: /));
    await m.push({ readOnly: true });
    expect(screen.queryAllByRole("textbox")).toEqual([]);
    expect(screen.queryAllByRole("button")).toEqual([]);
    expect(status()).toBe(
      "Could not save: This spreadsheet is view-only. Ask its owner for edit access.",
    );
  });
  it("keeps Undo, with focus on it, when Undo does not go through", async () => {
    const removed = { row: 2, cells: ["GitHub", "https://github.com/ada"] };
    const { changes } = mount({}, [
      done(removed),
      { status: "failed", error: { code: "Unknown", message: "HTTP 400" } },
    ]);
    await fireEvent.click(
      screen.getByRole("button", { name: "Remove GitHub" }),
    );
    await fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await until(() => expect(status()).toMatch(/^Could not save: /));
    const undo = await screen.findByRole("button", { name: "Undo" });
    await until(() => expect(document.activeElement).toBe(undo));
    expect(names()).toEqual(["Email", "Website"]);
    await fireEvent.click(undo);
    await until(() => expect(names()).toEqual(["Email", "GitHub", "Website"]));
    expect(changes()).toHaveLength(3);
  });
  it("follows the sheet when a new copy of the tracker arrives", async () => {
    const { push } = mount();
    await push({
      details: [
        { name: "Phone", value: "+44 20 7946 0000" },
        { name: "Email", value: "new@example.com" },
      ],
    });
    expect(names()).toEqual(["Phone", "Email"]);
    expect(valueOf("Email").value).toBe("new@example.com");
  });

  describe("on a read-only tracker", () => {
    it("shows names and values as text, Not set for an empty value, and no write control", () => {
      const { rpc } = mount({ readOnly: true });
      expect(screen.queryAllByRole("textbox")).toEqual([]);
      expect(screen.queryAllByRole("button")).toEqual([]);
      const pairs = [...document.querySelectorAll("dl > div")].map((p) => [
        p.querySelector("dt")?.textContent,
        p.querySelector("dd")?.textContent,
      ]);
      expect(pairs).toEqual([
        ["Email", "ada@example.com"],
        ["GitHub", "https://github.com/ada"],
        ["Website", "Not set"],
      ]);
      expect(screen.getByRole("heading", { name: "My details" })).toBeTruthy();
      expect(rpc).not.toHaveBeenCalled();
    });
    it("shows the predefined names when the sheet has no tab", () => {
      mount({ readOnly: true, details: undefined });
      expect(document.querySelectorAll("dl > div")).toHaveLength(6);
      expect(screen.getAllByText("Not set")).toHaveLength(6);
    });
  });
});
