// @vitest-environment happy-dom
import { fireEvent, screen, within } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { DetailChange } from "@/tracker/details";
import { must } from "@@/test/helpers/must";
import { renderSection } from "@@/test/helpers/services";
import { clickButton, settingsSnap } from "@@/test/helpers/settings";
import { until } from "@@/test/helpers/until";
import DetailsSection from "./DetailsSection.svelte";

const details = [
  { name: "Phone", value: "007" },
  { name: "GitHub", value: "gh" },
  { name: "Email", value: "" },
];

function setup(
  over: Partial<TrackerSnapshot> = {},
  props: Record<string, unknown> = {},
) {
  const answers: WriteOutcome[] = [];
  const rpc = vi.fn<(method: string, params: unknown) => Promise<WriteOutcome>>(
    async () => answers.shift() ?? { status: "done", result: null },
  );
  const view = renderSection(DetailsSection, {
    snapshot: settingsSnap({ details, ...over }),
    rpc,
    ...props,
  });
  const changes = () =>
    rpc.mock.calls
      .filter(([m]) => m === "tracker.changeDetail")
      .map(([, c]) => c as DetailChange);
  return { ...view, rpc, answers, changes };
}

const names = () =>
  screen
    .queryAllByLabelText<HTMLInputElement>("Name")
    .map((input) => input.value);
const value = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const status = () => screen.getByRole("status").textContent;

/** Types as a user does: the field has the focus, and loses it to `to` (or to nothing). */
async function put(input: HTMLElement, text: string, to?: HTMLElement) {
  input.focus();
  await fireEvent.input(input, { target: { value: text } });
  if (to) to.focus();
  else input.blur();
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("DetailsSection", () => {
  it("lists every detail with its fields named, an empty value as Not set", () => {
    setup();
    expect(screen.getByRole("heading", { name: "My details" })).toBeTruthy();
    expect(names()).toEqual(["Phone", "GitHub", "Email"]);
    expect(value("Phone value").value).toBe("007");
    expect(value("Email value").placeholder).toBe("Not set");
    expect(screen.getByRole("button", { name: "Remove GitHub" })).toBeTruthy();
    expect(screen.getByText(/anyone you share the sheet with/)).toBeTruthy();
  });

  it("offers nothing to change while the tab was never read, e.g. signed out in a new browser", async () => {
    for (const over of [{}, { readOnly: true }]) {
      const { rpc, unmount } = setup({ details: undefined, ...over } as never);
      expect(
        screen.getByText(
          "Your details show here once the tracker can be read.",
        ),
      ).toBeTruthy();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(screen.queryByRole("button")).toBeNull();
      expect(rpc).not.toHaveBeenCalled();
      unmount();
    }
  });

  it("asks what became of a change when the worker stops before it answers", async () => {
    const { rpc, changes } = setup();
    rpc.mockRejectedValueOnce(new Error("The message channel closed"));
    await put(value("GitHub value"), "x");
    await until(() =>
      expect(rpc).toHaveBeenCalledWith("tracker.load", undefined),
    );
    // The stored list does not have it: it was never made.
    await until(() => expect(screen.getByText(/^Could not save/)).toBeTruthy());
    expect(changes()).toHaveLength(1);
  });

  it("saves a field on leaving it, and on Enter", async () => {
    const { changes } = setup();
    await put(value("GitHub value"), "x");
    await until(() => expect(status()).toBe("GitHub saved."));
    const phone = value("Phone value");
    phone.focus();
    await fireEvent.input(phone, { target: { value: "008" } });
    await fireEvent.keyDown(phone, { key: "Enter", isComposing: true });
    expect(changes()).toHaveLength(1);
    await fireEvent.keyDown(phone, { key: "Enter" });
    await until(() => expect(status()).toBe("Phone saved."));
    expect(document.activeElement).toBe(phone);
    phone.blur();
    expect(changes()).toEqual([
      { type: "editDetail", name: "GitHub", field: "value", text: "x" },
      { type: "editDetail", name: "Phone", field: "value", text: "008" },
    ]);
  });

  it("shows a name problem under its row, tied to the field", async () => {
    const { changes } = setup();
    const name = must(screen.getAllByLabelText<HTMLInputElement>("Name")[0]);
    await put(name, "github");
    const error = screen.getByText("“GitHub” is already in the list.");
    expect(error.getAttribute("role")).toBe("alert");
    expect(must(name.closest("li")).contains(error)).toBe(true);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(name.getAttribute("aria-describedby")).toBe(error.id);
    expect(name.value).toBe("github");
    expect(changes()).toEqual([]);
  });

  it("adds a row with the cursor in its Name, and takes it away when it is left empty", async () => {
    const { changes } = setup();
    await clickButton("Add a detail");
    await until(() => expect(names()).toHaveLength(4));
    const name = must(screen.getAllByLabelText<HTMLInputElement>("Name")[3]);
    expect(document.activeElement).toBe(name);
    value("Value").focus(); // still in the row
    await fireEvent(name, new FocusEvent("focusout"));
    expect(names()).toHaveLength(4);
    value("Value").blur();
    await until(() => expect(names()).toHaveLength(3));
    expect(changes()).toEqual([]);
  });

  it("writes a new detail once it has a name, and names its value field after it", async () => {
    const { changes } = setup();
    await clickButton("Add a detail");
    await until(() => expect(names()).toHaveLength(4));
    const name = must(screen.getAllByLabelText<HTMLInputElement>("Name")[3]);
    await put(name, "Fax", value("Value"));
    await until(() => expect(status()).toBe("Fax saved."));
    expect(document.activeElement).toBe(value("Fax value"));
    expect(changes()).toEqual([{ type: "addDetail", name: "Fax", value: "" }]);
  });

  it("removes at once with the focus on Undo, and puts it back with the focus on its Name", async () => {
    const { changes, rpc } = setup();
    await clickButton("Remove GitHub");
    expect(names()).toEqual(["Phone", "Email"]);
    expect(status()).toBe("GitHub removed.");
    const undo = screen.getByRole("button", { name: "Undo" });
    await until(() => expect(document.activeElement).toBe(undo));
    const removal = must(changes()[0]);
    expect(removal).toMatchObject({ type: "removeDetail", name: "GitHub" });
    await clickButton("Undo");
    expect(names()).toEqual(["Phone", "GitHub", "Email"]);
    await until(() =>
      expect(document.activeElement).toBe(screen.getAllByLabelText("Name")[1]),
    );
    await until(() => expect(status()).toBe("GitHub restored."));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    const { token } = removal as { token: string };
    expect(rpc).toHaveBeenLastCalledWith("tracker.undoRemoveDetail", { token });
  });

  it("gives the reason of a refused change", async () => {
    const { answers } = setup();
    answers.push({
      status: "failed",
      error: { code: "ReadOnly", message: "View-only." },
    });
    await put(value("GitHub value"), "x");
    await until(() =>
      expect(screen.getByText("Could not save: View-only.")).toBeTruthy(),
    );
    expect(value("GitHub value").value).toBe("x");
  });

  it("on a view-only tracker shows text only", () => {
    setup({ readOnly: true });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    const items = screen.getAllByRole("listitem");
    expect(within(must(items[0])).getByText("007")).toBeTruthy();
    expect(within(must(items[2])).getByText("Not set")).toBeTruthy();
  });

  it("saves what was typed when the section or the page goes away", async () => {
    const { changes, unmount } = setup();
    const input = value("GitHub value");
    await fireEvent.input(input, { target: { value: "1" } });
    await fireEvent(window, new Event("pagehide"));
    await until(() => expect(changes()).toHaveLength(1));
    await fireEvent.input(input, { target: { value: "2" } });
    unmount();
    await until(() => expect(changes()).toHaveLength(2));
  });

  it("waits for the click to end before a left field changes the page", async () => {
    vi.useFakeTimers();
    setup();
    const name = must(screen.getAllByLabelText<HTMLInputElement>("Name")[0]);
    name.focus();
    await fireEvent.input(name, { target: { value: "" } });
    await fireEvent.pointerDown(document.body);
    name.blur();
    await fireEvent.pointerUp(document.body);
    expect(screen.queryByText("Give this detail a name.")).toBeNull();
    await vi.advanceTimersByTimeAsync(0);
    expect(screen.getByText("Give this detail a name.")).toBeTruthy();
  });

  describe("Remove clicked while a field holds text that was not saved", () => {
    /** Types in `input`, then clicks `button` with the mouse; returns once the click is over. */
    async function typeThenClick(
      input: HTMLElement,
      text: string,
      button: string,
    ) {
      input.focus();
      await fireEvent.input(input, { target: { value: text } });
      const target = screen.getByRole("button", { name: button });
      await fireEvent.pointerDown(target);
      target.focus();
      await fireEvent.pointerUp(target);
      await fireEvent.click(target);
      await new Promise((done) => setTimeout(done, 10));
    }
    const undo = () => screen.queryByRole("button", { name: "Undo" });

    it("saves another row's text first, and keeps Undo and its focus", async () => {
      const { changes, rpc } = setup();
      await typeThenClick(value("Phone value"), "2", "Remove GitHub");
      await until(() =>
        expect(changes()).toMatchObject([
          { type: "editDetail", name: "Phone", field: "value", text: "2" },
          { type: "removeDetail", name: "GitHub" },
        ]),
      );
      expect(status()).toBe("GitHub removed.");
      expect(document.activeElement).toBe(must(undo()));
      await clickButton("Undo");
      await until(() => expect(status()).toBe("GitHub restored."));
      expect(rpc).toHaveBeenLastCalledWith(
        "tracker.undoRemoveDetail",
        expect.anything(),
      );
    });

    it("saves the removed row's own text first, so Undo has it", async () => {
      const { changes } = setup();
      await typeThenClick(value("GitHub value"), "new", "Remove GitHub");
      await until(() =>
        expect(changes()).toMatchObject([
          { type: "editDetail", name: "GitHub", field: "value", text: "new" },
          { type: "removeDetail", name: "GitHub" },
        ]),
      );
      expect(status()).toBe("GitHub removed.");
      expect(document.activeElement).toBe(must(undo()));
    });

    it("removes the row also when the other row's text is refused", async () => {
      const { changes } = setup();
      const name = must(screen.getAllByLabelText<HTMLInputElement>("Name")[0]);
      await typeThenClick(name, "", "Remove GitHub");
      await until(() =>
        expect(changes()).toMatchObject([
          { type: "removeDetail", name: "GitHub" },
        ]),
      );
      expect(screen.getByText("Give this detail a name.")).toBeTruthy();
      expect(names()).toEqual(["", "Email"]);
      expect(document.activeElement).toBe(must(undo()));
    });
  });

  it("saves a field once when the click that left it closes the section", async () => {
    vi.useFakeTimers();
    const { changes, unmount } = setup();
    const input = value("GitHub value");
    input.focus();
    await fireEvent.input(input, { target: { value: "x" } });
    await fireEvent.pointerDown(document.body);
    input.blur();
    await fireEvent.pointerUp(document.body);
    unmount();
    // Throws what a timer throws.
    await vi.advanceTimersByTimeAsync(0);
    expect(changes()).toMatchObject([{ name: "GitHub", text: "x" }]);
  });

  describe("a press whose end the page never hears of", () => {
    const type = async (input: HTMLElement, text: string) => {
      input.focus();
      await fireEvent.input(input, { target: { value: text } });
    };

    it("a right-click does not hold back Enter or leaving the field", async () => {
      const { changes } = setup();
      const input = value("GitHub value");
      await fireEvent.pointerDown(input, { button: 2 });
      await type(input, "pasted");
      await fireEvent.keyDown(input, { key: "Enter" });
      await until(() =>
        expect(changes()).toMatchObject([{ name: "GitHub", text: "pasted" }]),
      );
      const phone = value("Phone value");
      await fireEvent.pointerDown(phone, { button: 2 });
      await type(phone, "1");
      phone.blur();
      await until(() =>
        expect(changes()[1]).toMatchObject({ name: "Phone", text: "1" }),
      );
    });

    it("a context menu opened with the main button ends the press", async () => {
      const { changes } = setup();
      const input = value("GitHub value");
      await fireEvent.pointerDown(input, { button: 0, ctrlKey: true });
      await fireEvent.contextMenu(input);
      await type(input, "pasted");
      input.blur();
      await until(() =>
        expect(changes()).toMatchObject([{ name: "GitHub", text: "pasted" }]),
      );
    });

    it("the keyboard is never held back", async () => {
      const { changes } = setup();
      const input = value("GitHub value");
      await fireEvent.pointerDown(input, { button: 0 });
      await type(input, "typed");
      await fireEvent.keyDown(input, { key: "Tab" });
      input.blur();
      await until(() =>
        expect(changes()).toMatchObject([{ name: "GitHub", text: "typed" }]),
      );
    });
  });

  it("brings itself up and focuses its heading when the address asks for it", async () => {
    const scroll = vi
      .spyOn(Element.prototype, "scrollIntoView")
      .mockImplementation(() => {});
    const onrevealed = vi.fn();
    setup({}, { reveal: true, onrevealed });
    const heading = screen.getByRole("heading", { name: "My details" });
    await until(() => expect(onrevealed).toHaveBeenCalledTimes(1));
    expect(scroll.mock.contexts[0]).toBe(heading);
    expect(document.activeElement).toBe(heading);
  });
});
