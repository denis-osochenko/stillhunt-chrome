// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it, vi } from "vitest";
import { must } from "@@/test/helpers/must";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import { toneFromColour } from "@/tracker/tone";
import StatusPicker from "./StatusPicker.svelte";

const schema = {
  labels: [...SEED_LABELS],
  categories: [...SEED_CATEGORIES],
  settings: SEED_SETTINGS,
};

function setup(current = "Offer") {
  const onpick = vi.fn();
  const onopenchange = vi.fn();
  const view = render(StatusPicker, {
    props: {
      id: "st",
      label: "Status",
      query: { schema, extras: [], current, none: true },
      onpick,
      onopenchange,
    },
  });
  return { ...view, onpick, onopenchange };
}

const button = () =>
  must(document.querySelector<HTMLButtonElement>("button#st") ?? undefined);
const box = () => screen.queryByRole<HTMLInputElement>("combobox");
const openBox = () => must(box() ?? undefined);

describe("StatusPicker", () => {
  it("carries the host's description, closed and open", async () => {
    render(StatusPicker, {
      props: {
        id: "st",
        label: "Status",
        query: { schema, extras: [], current: "Offer", none: true },
        describedby: "note",
        onpick: vi.fn(),
      },
    });
    expect(button().getAttribute("aria-describedby")).toBe("note");
    await fireEvent.click(button());
    expect(openBox().getAttribute("aria-describedby")).toBe("note");
  });

  it("is closed at first: a button named by the label and the status, in its tone", () => {
    setup();
    const closed = screen.getByRole("button", { name: "Status Offer" });
    expect(closed).toBe(button());
    expect(closed.getAttribute("aria-haspopup")).toBe("listbox");
    expect(closed.getAttribute("aria-expanded")).toBe("false");
    const tone = must(
      toneFromColour(
        must(SEED_CATEGORIES.find((c) => c.name === "Offer")).color,
      ),
    );
    expect(closed.getAttribute("style")).toContain(
      `--tone-bg-light: ${tone.light.bg}`,
    );
    expect(closed.getAttribute("style")).toContain(
      `--tone-bg-dark: ${tone.dark.bg}`,
    );
    expect(closed.classList.contains("tinted")).toBe(true);
    expect(box()).toBeNull();
    expect(screen.queryByRole("listbox")).toBeNull();
  });

  it("says No status, untinted, for a job without one", () => {
    setup("");
    const closed = screen.getByRole("button", { name: "Status No status" });
    expect(closed.classList.contains("tinted")).toBe(false);
    expect(closed.getAttribute("style")).toBeNull();
  });

  // The DOM's own calls: Testing Library's fireEvent would flush Svelte itself.
  const press = (key: string) =>
    button().dispatchEvent(
      new KeyboardEvent("keydown", { key, cancelable: true }),
    );
  it.each([
    ["a click", () => button().click()],
    ["Enter", () => press("Enter")],
    ["Space", () => press(" ")],
    ["ArrowDown", () => press("ArrowDown")],
  ])("opens with %s, the box focused in the same turn", (_name, act) => {
    const { onopenchange } = setup();
    act();
    expect(box()?.id).toBe("st");
    expect(document.activeElement).toBe(box());
    expect(document.querySelector("button#st")).toBeNull();
    expect(screen.getByLabelText("Status")).toBe(box());
    expect(onopenchange.mock.calls).toEqual([[true]]);
  });

  it("takes its opening keys from what is around it, and no others", async () => {
    const seen = vi.fn();
    document.body.addEventListener("keydown", seen);
    try {
      setup();
      for (const key of ["Escape", "Tab", "a"])
        await fireEvent.keyDown(button(), { key });
      expect(seen).toHaveBeenCalledTimes(3);
      expect(await fireEvent.keyDown(button(), { key: "Enter" })).toBe(false);
      expect(seen).toHaveBeenCalledTimes(3);
    } finally {
      document.body.removeEventListener("keydown", seen);
    }
  });

  it("does not open on a key held down", async () => {
    setup();
    await fireEvent.keyDown(button(), { key: "Enter", repeat: true });
    expect(box()).toBeNull();
  });

  it("has the focus on the button again after a pick", async () => {
    const { onpick, onopenchange } = setup();
    await fireEvent.click(button());
    await fireEvent.click(screen.getByRole("option", { name: /Applied/ }));
    expect(onpick.mock.calls).toEqual([["Applied"]]);
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(button());
    expect(onopenchange.mock.calls).toEqual([[true], [false]]);
  });

  it("has the focus on the button again after Esc, and drops the typed text", async () => {
    const { onpick } = setup();
    await fireEvent.click(button());
    await fireEvent.input(openBox(), { target: { value: "Phone" } });
    await fireEvent.keyDown(openBox(), { key: "Escape" });
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(button());
    expect(onpick).not.toHaveBeenCalled();
    await fireEvent.click(button());
    expect(openBox().value).toBe("");
  });

  it("leaves the focus where the user put it", async () => {
    const { onopenchange } = setup();
    await fireEvent.click(button());
    const other = document.createElement("button");
    document.body.append(other);
    other.focus();
    await tick();
    expect(box()).toBeNull();
    expect(document.activeElement).toBe(other);
    expect(onopenchange.mock.calls).toEqual([[true], [false]]);
    other.remove();
  });

  it("does not take the focus back when Tab leaves it in the box", async () => {
    vi.useFakeTimers();
    try {
      setup();
      await fireEvent.click(button());
      await fireEvent.keyDown(openBox(), { key: "Tab" });
      await vi.runAllTimersAsync();
      expect(box()).toBeNull();
      expect(document.activeElement).not.toBe(button());
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not let a press on the label take the focus from the open box", async () => {
    setup();
    const label = must(document.querySelector("label"));
    expect(await fireEvent.mouseDown(label)).toBe(true);
    await fireEvent.click(button());
    expect(await fireEvent.mouseDown(label)).toBe(false);
  });

  it("says that the list is closed when it goes away open", async () => {
    const { unmount, onopenchange } = setup();
    await fireEvent.click(button());
    unmount();
    await tick();
    expect(onopenchange.mock.calls).toEqual([[true], [false]]);
  });
});
