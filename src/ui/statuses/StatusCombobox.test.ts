// @vitest-environment happy-dom
import { fireEvent, render, screen, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it, vi } from "vitest";
import { must } from "@@/test/helpers/must";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import { toneFromColour } from "@/tracker/tone";
import { toneStyle } from "@/ui/kit/tone-style";
import { REFUSAL, type StatusQuery } from "./options";
import StatusCombobox from "./StatusCombobox.svelte";

const schema = {
  labels: [...SEED_LABELS],
  categories: [...SEED_CATEGORIES],
  settings: SEED_SETTINGS,
};

type Query = Omit<StatusQuery, "text">;
const query = (over: Partial<Query> = {}): Query => ({
  schema,
  extras: [],
  current: "Offer",
  none: false,
  ...over,
});

function setup(over: Partial<Query> = {}, floating = true, id = "st") {
  const onpick = vi.fn();
  const onclose = vi.fn();
  const view = render(StatusCombobox, {
    props: { id, query: query(over), floating, onpick, onclose },
  });
  const box = must(document.getElementById(id)) as HTMLInputElement;
  return { ...view, box, onpick, onclose };
}

const type = async (box: HTMLInputElement, value: string) => {
  await fireEvent.input(box, { target: { value } });
  await tick();
};
/** The row the box announces; it has to be in the page. */
const active = (box: HTMLElement) =>
  must(
    document.getElementById(box.getAttribute("aria-activedescendant") ?? ""),
  );
const options = () => screen.queryAllByRole("option");
const status = () => screen.getByRole("status").textContent?.trim();
/** happy-dom rewrites a style attribute, so compare the declarations. */
const declarations = (style: string | null | undefined) =>
  (style ?? "")
    .split(";")
    .map((s) => s.trim())
    .filter(Boolean);
const toneOf = (category: string) =>
  declarations(
    toneStyle(
      toneFromColour(
        must(SEED_CATEGORIES.find((c) => c.name === category)).color,
      ),
    ),
  );
/** The element that scrolls and floats: the list box's parent. */
const popup = () =>
  must(screen.getByRole("listbox").parentElement ?? undefined);

describe("StatusCombobox", () => {
  it("is a combobox over a list box, with the box focused", () => {
    const { box } = setup();
    expect(box.getAttribute("role")).toBe("combobox");
    expect(box.getAttribute("aria-expanded")).toBe("true");
    expect(box.getAttribute("aria-autocomplete")).toBe("list");
    expect(box.getAttribute("autocomplete")).toBe("off");
    expect(box.getAttribute("maxlength")).toBe("100");
    expect(box.placeholder).toBe("Find or type a new status");
    expect(box.getAttribute("aria-controls")).toBe(
      screen.getByRole("listbox").id,
    );
    expect(document.activeElement).toBe(box);
  });

  it("groups the statuses by category, marks the current one and announces the highlighted one", () => {
    const { box } = setup();
    const names = screen
      .getAllByRole("group")
      .map(
        (g) =>
          document.getElementById(g.getAttribute("aria-labelledby") ?? "")
            ?.textContent,
      );
    expect(names).toEqual([
      "Saved",
      "Applied",
      "In progress",
      "Offer",
      "Closed",
    ]);
    const row = active(box);
    expect(row.textContent).toContain("Offer");
    expect(row.getAttribute("aria-selected")).toBe("true");
    expect(row.getAttribute("aria-current")).toBe("true");
    expect(
      options().filter((o) => o.getAttribute("aria-selected") === "true"),
    ).toHaveLength(1);
    expect(status()).toBe("");
  });

  it("marks the matching part and counts the matches", async () => {
    const { box } = setup();
    await type(box, "tech-int");
    expect(document.querySelector("mark")?.textContent).toBe("Tech int");
    expect(active(box).textContent?.trim()).toBe("Tech interview");
    expect(status()).toBe("1 status matches");
    await type(box, "interview");
    expect(status()).toBe("2 statuses match");
    await type(box, "zzz");
    expect(status()).toBe("0 statuses match");
    await type(box, "  ");
    expect(status()).toBe("");
  });

  it("does not count No status as a status", async () => {
    const { box } = setup({ current: "", none: true });
    await type(box, "status");
    expect(screen.getByRole("option", { name: /No status/ })).toBeTruthy();
    expect(status()).toBe("0 statuses match");
  });

  it("offers to add under each category, in that category's tone", async () => {
    const { box } = setup();
    await type(box, "Phone screen");
    expect(screen.getByRole("listbox").textContent).toContain(
      "Add “Phone screen” as a new status under",
    );
    expect(options()).toHaveLength(5);
    const row = screen.getByRole("option", {
      name: "Add Phone screen under In progress",
    });
    expect(active(box)).toBe(row);
    const pill = must(row.querySelector(".sh-pill"));
    expect(pill.textContent?.trim()).toBe("Phone screen");
    expect(declarations(pill.getAttribute("style"))).toEqual(
      toneOf("In progress"),
    );
    expect(row.textContent).toContain("In progress");
  });

  it("paints a status row's dot and ground in its tone, for both themes", () => {
    setup();
    const row = screen.getByRole("option", { name: /Tech interview/ });
    const own = declarations(row.getAttribute("style"));
    expect(own).toEqual(toneOf("In progress"));
    expect(own.join()).toContain("--tone-dot-light");
    expect(own.join()).toContain("--tone-dot-dark");
    expect(row.querySelector(".sh-dot")).toBeTruthy();
    expect(row.classList.contains("sh-tone-set")).toBe(true);
  });

  it("offers a single add row without categories", async () => {
    const { box, onpick } = setup({ schema: { ...schema, categories: [] } });
    await type(box, "Phone screen");
    const row = screen.getByRole("option", { name: "Add Phone screen" });
    expect(row.textContent?.trim()).toBe("Add “Phone screen”");
    await fireEvent.click(row);
    expect(onpick.mock.calls).toEqual([["Phone screen", ""]]);
  });

  it("shows the refusal in the list and the live region, and Enter does nothing", async () => {
    const { box, onpick, onclose } = setup();
    await type(box, "a,b");
    expect(options()).toHaveLength(0);
    expect(box.getAttribute("aria-activedescendant")).toBeNull();
    expect(within(popup()).getByText(REFUSAL)).toBeTruthy();
    expect(status()).toBe(REFUSAL);
    expect(await fireEvent.keyDown(box, { key: "Enter" })).toBe(false);
    expect(onpick).not.toHaveBeenCalled();
    expect(onclose).not.toHaveBeenCalled();
  });

  it("keeps Enter from the form around it, and its keys from listeners around it", async () => {
    const form = document.createElement("form");
    document.body.append(form);
    const seen = vi.fn();
    const submit = vi.fn();
    form.addEventListener("keydown", seen);
    form.addEventListener("submit", submit);
    const onpick = vi.fn();
    render(StatusCombobox, {
      target: form,
      props: {
        id: "st",
        query: query(),
        floating: false,
        onpick,
        onclose: vi.fn(),
      },
    });
    const box = must(document.getElementById("st"));
    for (const key of ["ArrowDown", "ArrowUp", "ArrowLeft", "Home", "x"])
      await fireEvent.keyDown(box, { key });
    expect(await fireEvent.keyDown(box, { key: "Enter" })).toBe(false);
    expect(await fireEvent.keyDown(box, { key: "Escape" })).toBe(false);
    expect(seen).not.toHaveBeenCalled();
    expect(submit).not.toHaveBeenCalled();
    expect(onpick).toHaveBeenCalledWith("Offer");
    await fireEvent.keyDown(box, { key: "Tab" });
    expect(seen).toHaveBeenCalledTimes(1);
    form.remove();
  });

  it("ignores Enter during a composition", async () => {
    const { box, onpick, onclose } = setup();
    await fireEvent.keyDown(box, { key: "Enter", isComposing: true });
    expect(onpick).not.toHaveBeenCalled();
    expect(onclose).not.toHaveBeenCalled();
  });

  it("keeps the typed text and the highlighted row when a new query arrives", async () => {
    const { box, rerender, onpick, onclose } = setup();
    await type(box, "interview");
    await fireEvent.keyDown(box, { key: "ArrowDown" });
    expect(active(box).textContent).toContain("Final interview");
    await rerender({
      id: "st",
      floating: true,
      onpick,
      onclose,
      query: query({
        schema: {
          ...schema,
          labels: [
            { label: "Phone interview", category: "Saved" },
            ...SEED_LABELS,
          ],
        },
      }),
    });
    expect(box.value).toBe("interview");
    expect(document.getElementById("st")).toBe(box);
    expect(document.activeElement).toBe(box);
    expect(active(box).textContent).toContain("Final interview");
  });

  it("highlights under the pointer and picks on a click, without taking the focus", async () => {
    const { box, onpick, onclose } = setup();
    const row = screen.getByRole("option", { name: /Applied/ });
    await fireEvent.pointerMove(must(row.querySelector(".sh-dot")));
    expect(active(box)).toBe(row);
    // A cancelled pointerdown or mousedown leaves the focus where it is.
    expect(await fireEvent.pointerDown(row)).toBe(false);
    expect(await fireEvent.mouseDown(row)).toBe(false);
    await fireEvent.click(row);
    expect(onpick.mock.calls).toEqual([["Applied"]]);
    expect(onclose.mock.calls).toEqual([["pick"]]);
  });

  it("keeps the focus when the list is pressed beside a row", async () => {
    const { onpick } = setup();
    const list = screen.getByRole("listbox");
    expect(await fireEvent.mouseDown(list)).toBe(false);
    await fireEvent.click(list);
    expect(onpick).not.toHaveBeenCalled();
  });

  it("closes on Esc without picking", async () => {
    const { box, onpick, onclose } = setup();
    await fireEvent.keyDown(box, { key: "Escape" });
    expect(onclose.mock.calls).toEqual([["escape"]]);
    expect(onpick).not.toHaveBeenCalled();
  });

  it("closes as left when the focus goes elsewhere", () => {
    const { onclose } = setup();
    const other = document.createElement("button");
    document.body.append(other);
    other.focus();
    expect(onclose.mock.calls).toEqual([["away"]]);
    other.remove();
  });

  it("stays open when the window loses the focus and the box keeps it", async () => {
    const { box, onclose } = setup();
    await fireEvent.blur(box);
    expect(document.activeElement).toBe(box);
    expect(onclose).not.toHaveBeenCalled();
  });

  it("scrolls the highlighted row into view, not for the pointer", async () => {
    const scrolled: string[] = [];
    const before = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = function () {
      scrolled.push(this.textContent?.trim() ?? "");
    };
    try {
      const { box } = setup();
      await tick();
      expect(scrolled.at(-1)).toContain("Offer");
      await fireEvent.keyDown(box, { key: "ArrowDown" });
      await tick();
      expect(scrolled.at(-1)).toContain("Accepted");
      const count = scrolled.length;
      await fireEvent.pointerMove(
        screen.getByRole("option", { name: /Applied/ }),
      );
      await tick();
      expect(scrolled).toHaveLength(count);
    } finally {
      HTMLElement.prototype.scrollIntoView = before;
    }
  });

  it("shows a floating list as a popover, and hides it when it goes", async () => {
    const show = vi.fn();
    const hide = vi.fn();
    const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
    const before = [proto.showPopover, proto.hidePopover];
    proto.showPopover = show;
    proto.hidePopover = hide;
    try {
      const { unmount, onclose } = setup();
      expect(popup().getAttribute("popover")).toBe("manual");
      expect(show).toHaveBeenCalledTimes(1);
      unmount();
      await tick();
      expect(hide).toHaveBeenCalledTimes(1);
      expect(onclose).not.toHaveBeenCalled();
    } finally {
      [proto.showPopover, proto.hidePopover] = before;
    }
  });

  it("is part of the page and leaves the focus alone when inline", () => {
    const { box } = setup({}, false);
    expect(popup().hasAttribute("popover")).toBe(false);
    expect(document.activeElement).not.toBe(box);
  });

  it("keeps the list's scroller out of the Tab order", () => {
    setup();
    expect(popup().getAttribute("tabindex")).toBe("-1");
  });

  it("gives each picker on a page its own ids", () => {
    setup({}, false, "a");
    setup({}, false, "b");
    const ids = [...document.querySelectorAll("[id]")].map((el) => el.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const box of screen.getAllByRole("combobox")) {
      const list = must(
        document.getElementById(box.getAttribute("aria-controls") ?? ""),
      );
      expect(within(list).getAllByRole("option")).toContain(active(box));
    }
  });
});
