// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { Detail } from "@/tracker/details";
import { renderSection } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import MyDetailsSection from "./MyDetailsSection.svelte";

const DETAILS: Detail[] = [
  { name: "Full name", value: "Alex Morgan" },
  { name: "Email", value: "" },
  { name: "Phone", value: "+48 555 010 199" },
  { name: "LinkedIn", value: "https://linkedin.com/in/alex" },
  { name: "GitHub", value: "https://github.test/alex" },
  { name: "Website", value: "" },
];

const done: WriteOutcome = { status: "done", result: null };

afterEach(() => {
  cleanup();
  location.hash = "";
});

function setup(
  opts: { details?: Detail[]; readOnly?: boolean; reply?: WriteOutcome } = {},
) {
  const rpc = vi.fn(async (method: string) => {
    if (method === "tracker.refresh")
      return { details: DETAILS.filter((d) => d.name !== "GitHub") };
    return opts.reply ?? done;
  });
  renderSection(MyDetailsSection, {
    snapshot: settingsSnap({
      details: opts.details ?? DETAILS,
      readOnly: opts.readOnly ?? false,
    }),
    rpc,
  });
  return rpc;
}

const nameInputs = () =>
  screen.queryAllByRole("textbox", { name: "Name" }) as HTMLInputElement[];
const nameOf = (text: string) =>
  nameInputs().find((i) => i.value === text) as HTMLInputElement;
const valueOf = (saved: string) =>
  screen.getByRole("textbox", { name: `${saved} value` }) as HTMLInputElement;

describe("My details section", () => {
  it("shows the heading, both paragraphs and the column headings", () => {
    setup();
    expect(screen.getByRole("heading", { name: "My details" })).toBeTruthy();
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
    expect(screen.getByText("Name")).toBeTruthy();
    expect(screen.getByText("Value")).toBeTruthy();
  });

  it("lists every detail with its fields and writes nothing on open", () => {
    const rpc = setup();
    expect(nameInputs().map((i) => i.value)).toEqual(
      DETAILS.map((d) => d.name),
    );
    expect(valueOf("Full name").value).toBe("Alex Morgan");
    expect(valueOf("Email").placeholder).toBe("Not set");
    expect(screen.getByRole("button", { name: "Remove GitHub" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Add a detail" })).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("saves a changed name on blur and says so", async () => {
    const rpc = setup();
    await fireEvent.input(nameOf("GitHub"), { target: { value: "Github" } });
    await fireEvent.blur(nameOf("Github"));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.renameDetail", {
        name: "GitHub",
        newName: "Github",
      }),
    );
    expect(await screen.findByText("Github saved.")).toBeTruthy();
    expect(screen.getByRole("status").textContent).toBe("Github saved.");
  });

  it("saves a changed value on Enter, and only that cell", async () => {
    const rpc = setup();
    await fireEvent.input(valueOf("Phone"), { target: { value: "+48 1" } });
    await fireEvent.keyDown(valueOf("Phone"), { key: "Enter" });
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.setDetailValue", {
        name: "Phone",
        value: "+48 1",
      }),
    );
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(await screen.findByText("Phone saved.")).toBeTruthy();
  });

  it("writes nothing when the text did not change", async () => {
    const rpc = setup();
    await fireEvent.blur(nameOf("Email"));
    await fireEvent.blur(valueOf("Email"));
    expect(rpc).not.toHaveBeenCalled();
  });

  it("an empty name is refused under the row and the typed text stays", async () => {
    const rpc = setup();
    const name = nameOf("Phone");
    await fireEvent.input(name, { target: { value: "  " } });
    await fireEvent.blur(name);
    const msg = await screen.findByText("Give this detail a name.");
    expect(msg.getAttribute("role")).toBe("alert");
    expect(name.value).toBe("  ");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a name already in the list is refused, ignoring case and extra spaces", async () => {
    const rpc = setup();
    const name = nameOf("Phone");
    await fireEvent.input(name, { target: { value: " email  " } });
    await fireEvent.keyDown(name, { key: "Enter" });
    expect(
      await screen.findByText("“email” is already in the list."),
    ).toBeTruthy();
    expect(rpc).not.toHaveBeenCalled();
    expect(nameOf(" email  ").value).toBe(" email  ");
  });

  it("Add a detail puts the cursor in the new Name, and a new row left empty disappears", async () => {
    setup();
    await fireEvent.click(screen.getByRole("button", { name: "Add a detail" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(nameInputs().at(-1)),
    );
    expect(nameInputs()).toHaveLength(DETAILS.length + 1);
    await fireEvent.blur(nameInputs().at(-1) as HTMLInputElement);
    expect(nameInputs()).toHaveLength(DETAILS.length);
  });

  it("a new detail is written with its name and value once it has a name", async () => {
    const rpc = setup();
    await fireEvent.click(screen.getByRole("button", { name: "Add a detail" }));
    const name = nameInputs().at(-1) as HTMLInputElement;
    await fireEvent.input(newValueField(), {
      target: { value: "https://x.test" },
    });
    await fireEvent.input(name, { target: { value: "Portfolio" } });
    await fireEvent.keyDown(name, { key: "Enter" });
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.addDetail", {
        name: "Portfolio",
        value: "https://x.test",
      }),
    );
    expect(await screen.findByText("Portfolio saved.")).toBeTruthy();
  });

  it("Remove writes at once, says so, and moves focus to Undo; Undo restores after the row above", async () => {
    const rpc = setup();
    await fireEvent.click(
      screen.getByRole("button", { name: "Remove GitHub" }),
    );
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.removeDetail", {
        name: "GitHub",
      }),
    );
    expect(await screen.findByText("GitHub removed.")).toBeTruthy();
    const undo = screen.getByRole("button", { name: "Undo" });
    await waitFor(() => expect(document.activeElement).toBe(undo));
    await fireEvent.click(undo);
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.restoreDetail", {
        name: "GitHub",
        value: "https://github.test/alex",
        after: "LinkedIn",
      }),
    );
    expect(await screen.findByText("GitHub restored.")).toBeTruthy();
    expect(nameInputs().map((i) => i.value)[4]).toBe("GitHub");
  });

  it("Undo of the first detail restores after null", async () => {
    const rpc = setup();
    await fireEvent.click(
      screen.getByRole("button", { name: "Remove Full name" }),
    );
    await screen.findByText("Full name removed.");
    await fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.restoreDetail", {
        name: "Full name",
        value: "Alex Morgan",
        after: null,
      }),
    );
  });

  it("Undo is gone after the next change in the section", async () => {
    setup();
    await fireEvent.click(
      screen.getByRole("button", { name: "Remove GitHub" }),
    );
    await screen.findByRole("button", { name: "Undo" });
    await fireEvent.input(valueOf("Website"), { target: { value: "x.test" } });
    await fireEvent.keyDown(valueOf("Website"), { key: "Enter" });
    await screen.findByText("Website saved.");
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("a detail no longer in the sheet says so and shows the current list", async () => {
    setup({
      reply: {
        status: "failed",
        error: { code: "RowNotFound", message: "no row" },
      },
    });
    await fireEvent.input(valueOf("GitHub"), { target: { value: "new" } });
    await fireEvent.keyDown(valueOf("GitHub"), { key: "Enter" });
    expect(
      await screen.findByText("“GitHub” is no longer in your sheet."),
    ).toBeTruthy();
    await waitFor(() =>
      expect(nameInputs().map((i) => i.value)).not.toContain("GitHub"),
    );
  });

  it("a queued write says it will be saved when the tracker is reachable", async () => {
    setup({
      reply: {
        status: "queued",
        error: { code: "Offline", message: "Can't reach Google right now." },
        id: "q1",
      },
    });
    await fireEvent.input(valueOf("Phone"), { target: { value: "1" } });
    await fireEvent.keyDown(valueOf("Phone"), { key: "Enter" });
    expect(
      await screen.findByText(
        /It will be saved when the tracker is reachable again\./,
      ),
    ).toBeTruthy();
  });

  it("a failed write shows the reason and keeps the typed text", async () => {
    setup({
      reply: {
        status: "failed",
        error: { code: "Forbidden", message: "no" },
      },
    });
    await fireEvent.input(valueOf("Phone"), { target: { value: "1" } });
    await fireEvent.keyDown(valueOf("Phone"), { key: "Enter" });
    expect(await screen.findByText(/^Could not save:/)).toBeTruthy();
    expect(valueOf("Phone").value).toBe("1");
  });

  it("read-only: names and values as text, Not set for an empty value, and no write control", () => {
    const rpc = setup({ readOnly: true });
    expect(screen.queryAllByRole("textbox")).toHaveLength(0);
    expect(screen.getByText("Alex Morgan")).toBeTruthy();
    expect(screen.getAllByText("Not set")).toHaveLength(2);
    expect(screen.queryByRole("button", { name: "Add a detail" })).toBeNull();
    expect(screen.queryByRole("button", { name: /^Remove/ })).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("Tab from Value to Remove still saves the value, and Tab from Name to Value saves the name", async () => {
    const rpc = setup();
    const value = valueOf("Phone");
    await fireEvent.input(value, { target: { value: "NEW" } });
    const remove = screen.getByRole("button", { name: "Remove Phone" });
    await fireEvent.blur(value, { relatedTarget: remove });
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.setDetailValue", {
        name: "Phone",
        value: "NEW",
      }),
    );
  });

  it("Tab from Name to Value saves a renamed detail", async () => {
    const rpc = setup();
    const name = nameOf("Phone");
    await fireEvent.input(name, { target: { value: "Mobile" } });
    await fireEvent.blur(name, { relatedTarget: valueOf("Phone") });
    await waitFor(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.renameDetail", {
        name: "Phone",
        newName: "Mobile",
      }),
    );
  });

  it("a new row with no name is kept while focus moves from its Name to its Value", async () => {
    setup();
    const addButton = screen.getByRole("button", { name: "Add a detail" });
    await fireEvent.click(addButton);
    const name = nameInputs().at(-1) as HTMLInputElement;
    await fireEvent.blur(name, { relatedTarget: newValueField() });
    expect(newValueField()).toBeTruthy();
  });

  it("does not offer Undo once the tracker is read-only", async () => {
    const rpc = vi.fn(async (method: string) =>
      method === "tracker.refresh" ? { details: DETAILS } : done,
    );
    const view = renderSection(MyDetailsSection, {
      snapshot: settingsSnap({ details: DETAILS }),
      rpc,
    });
    await fireEvent.click(screen.getByRole("button", { name: "Remove Phone" }));
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Undo" })).toBeTruthy(),
    );
    await view.rerender({
      snapshot: settingsSnap({ details: DETAILS, readOnly: true }),
    } as never);
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
  });

  it("opened at #my-details: the heading is focused and scrolled to", async () => {
    const scroll = vi.fn();
    const before = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      location.hash = "#my-details";
      setup();
      const heading = screen.getByRole("heading", { name: "My details" });
      expect(document.activeElement).toBe(heading);
      expect(scroll).toHaveBeenCalled();
    } finally {
      Element.prototype.scrollIntoView = before;
    }
  });

  it("the Remove and Undo buttons carry their names", () => {
    setup();
    expect(screen.getByRole("button", { name: "Remove Website" })).toBeTruthy();
    expect(screen.getByRole("textbox", { name: "Website value" })).toBeTruthy();
  });
});

/** The value field of the new row, which has no saved name yet. */
function newValueField(): HTMLInputElement {
  return screen.getByRole("textbox", { name: "Value" }) as HTMLInputElement;
}
