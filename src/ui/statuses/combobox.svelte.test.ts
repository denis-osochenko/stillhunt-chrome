// @vitest-environment happy-dom
import { flushSync } from "svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SEED_CATEGORIES } from "@/tracker/categories";
import { SEED_LABELS } from "@/tracker/labels";
import { SEED_SETTINGS } from "@/tracker/settings";
import { createCombobox } from "./combobox.svelte";
import type { StatusQuery } from "./options";

const schema = {
  labels: [...SEED_LABELS],
  categories: [...SEED_CATEGORIES],
  settings: SEED_SETTINGS,
};

function setup(over: Partial<StatusQuery> = {}) {
  const onpick = vi.fn();
  const onclose = vi.fn();
  const state = $state({
    query: { schema, extras: [], current: "Offer", none: false, ...over },
  });
  const combo = createCombobox({ query: () => state.query, onpick, onclose });
  const active = () => combo.list.rows[combo.active]?.label;
  return { combo, state, onpick, onclose, active };
}

const key = (k: string, more: KeyboardEventInit = {}) => {
  const e = new KeyboardEvent("keydown", {
    key: k,
    bubbles: true,
    cancelable: true,
    ...more,
  });
  const stop = vi.spyOn(e, "stopPropagation");
  return { e, stop };
};

afterEach(() => {
  vi.useRealTimers();
});

describe("combobox state", () => {
  it("starts on the current status, and on the list's start after typing", () => {
    const { combo, active } = setup();
    expect(active()).toBe("Offer");
    combo.type("interview");
    expect(active()).toBe("Tech interview");
    combo.type("");
    expect(active()).toBe("Offer");
  });

  it("moves with the arrows and wraps at both ends", () => {
    const { combo, active } = setup({ current: "Saved" });
    combo.keydown(key("ArrowUp").e);
    expect(active()).toBe("Position closed");
    combo.keydown(key("ArrowDown").e);
    expect(active()).toBe("Saved");
    combo.keydown(key("ArrowDown").e);
    expect(active()).toBe("Applied");
  });

  it("keeps the highlighted row by its id when the rows change, and the typed text", () => {
    const { combo, state, active } = setup();
    combo.type("interview");
    combo.keydown(key("ArrowDown").e);
    expect(active()).toBe("Final interview");
    const before = combo.active;
    state.query = {
      ...state.query,
      schema: {
        ...schema,
        labels: [
          { label: "Phone interview", category: "Saved" },
          ...SEED_LABELS,
        ],
      },
    };
    flushSync();
    expect(combo.text).toBe("interview");
    expect(combo.active).toBe(before + 1);
    expect(active()).toBe("Final interview");
  });

  it("highlights nothing for a job without a status: Enter does nothing, the arrows go in from either end", () => {
    const { combo, active, onpick, onclose } = setup({ current: "" });
    const last = combo.list.rows.length - 1;
    expect(combo.active).toBe(-1);
    combo.keydown(key("Enter").e);
    expect(onpick).not.toHaveBeenCalled();
    expect(onclose).not.toHaveBeenCalled();
    combo.keydown(key("ArrowUp").e);
    expect(combo.active).toBe(last);
    combo.keydown(key("ArrowDown").e);
    expect(active()).toBe("Saved");

    const other = setup({ current: "" });
    other.combo.keydown(key("ArrowDown").e);
    expect(other.active()).toBe("Saved");
  });

  // Enter must not pick a row that the user never saw highlighted.
  it("highlights nothing when the highlighted status is gone, until an arrow is pressed", () => {
    const { combo, state, active, onpick } = setup();
    combo.type("final");
    expect(active()).toBe("Final interview");
    state.query = {
      ...state.query,
      schema: {
        ...schema,
        labels: SEED_LABELS.filter((l) => l.label !== "Final interview"),
      },
    };
    flushSync();
    expect(combo.list.rows.map((r) => r.kind)).toContain("add");
    expect(combo.active).toBe(-1);
    combo.keydown(key("Enter").e);
    expect(onpick).not.toHaveBeenCalled();
    combo.keydown(key("ArrowDown").e);
    expect(combo.active).toBe(0);
  });

  it("goes from an add row to the status itself when somebody adds it meanwhile", () => {
    const { combo, state, onpick } = setup();
    combo.type("phone  Screen");
    expect(combo.list.rows[combo.active]).toMatchObject({ kind: "add" });
    state.query = {
      ...state.query,
      schema: {
        ...schema,
        labels: [
          { label: "Phone screen later", category: "Saved" },
          ...SEED_LABELS,
          { label: "Phone screen", category: "Offer" },
        ],
      },
    };
    flushSync();
    combo.keydown(key("Enter").e);
    expect(onpick.mock.calls).toEqual([["Phone screen"]]);
  });

  // PRD §3.1: with nothing typed or chosen, Enter changes nothing, also when the job was changed in the sheet meanwhile.
  it.each([
    ["untouched", () => {}],
    [
      "typed and cleared",
      (c: ReturnType<typeof setup>["combo"]) => {
        c.type("x");
        c.type("");
      },
    ],
  ])("follows the current status while %s", (_, before) => {
    const { combo, state, onpick, active } = setup({ current: "Applied" });
    before(combo);
    state.query = { ...state.query, current: "Offer" };
    flushSync();
    expect(active()).toBe("Offer");
    combo.keydown(key("Enter").e);
    expect(onpick.mock.calls).toEqual([["Offer"]]);
  });

  it("keeps a row chosen with the arrows when the current status changes", () => {
    const { combo, state, active } = setup({ current: "Saved" });
    combo.keydown(key("ArrowDown").e);
    state.query = { ...state.query, current: "Offer" };
    flushSync();
    expect(active()).toBe("Applied");
  });

  it("does not go from an add row to a status that is used but not listed", () => {
    const { combo, state } = setup({
      extras: [{ label: "Referred", category: "" }],
    });
    combo.type("Referred");
    combo.keydown(key("ArrowDown").e);
    const gone = combo.list.rows[combo.active] as { category: string };
    expect(gone).toMatchObject({ kind: "add" });
    state.query = {
      ...state.query,
      schema: {
        ...schema,
        categories: SEED_CATEGORIES.filter((c) => c.name !== gone.category),
      },
    };
    flushSync();
    expect(combo.active).toBe(-1);
  });

  it("highlights nothing when the category of the highlighted add row is gone", () => {
    const { combo, state } = setup();
    combo.type("interview");
    while (combo.list.rows[combo.active]?.kind !== "add")
      combo.keydown(key("ArrowDown").e);
    const gone = combo.list.rows[combo.active] as { category: string };
    state.query = {
      ...state.query,
      schema: {
        ...schema,
        categories: SEED_CATEGORIES.filter((c) => c.name !== gone.category),
      },
    };
    flushSync();
    expect(combo.active).toBe(-1);
  });

  it("can move through two rows with the same id", () => {
    const { combo } = setup({
      current: "Saved",
      schema: {
        ...schema,
        labels: [
          { label: "Saved", category: "Saved" },
          { label: "Saved", category: "Saved" },
          { label: "Applied", category: "Applied" },
        ],
      },
    });
    const first = combo.active;
    combo.keydown(key("ArrowDown").e);
    expect(combo.active).toBe(first + 1);
    combo.keydown(key("ArrowDown").e);
    expect(combo.active).toBe(first + 2);
  });

  it("picks a status without a category, an add row with it, and No status as empty", () => {
    const status = setup();
    status.combo.keydown(key("Enter").e);
    expect(status.onpick.mock.calls).toEqual([["Offer"]]);
    expect(status.onclose.mock.calls).toEqual([["pick"]]);

    const add = setup();
    add.combo.type("Phone screen");
    add.combo.keydown(key("Enter").e);
    expect(add.onpick.mock.calls).toEqual([["Phone screen", "In progress"]]);

    const none = setup({ current: "", none: true });
    none.combo.keydown(key("Enter").e);
    expect(none.onpick.mock.calls).toEqual([[""]]);
  });

  it("closes once: nothing after a pick or Esc counts as leaving", () => {
    const { combo, onpick, onclose } = setup();
    combo.keydown(key("Escape").e);
    combo.away();
    combo.pick(0);
    expect(onclose.mock.calls).toEqual([["escape"]]);
    expect(onpick).not.toHaveBeenCalled();
    combo.focused();
    combo.away();
    expect(onclose.mock.calls).toEqual([["escape"], ["away"]]);
  });

  it("claims the arrows, Enter and Esc", () => {
    for (const k of ["ArrowDown", "ArrowUp", "Enter", "Escape"]) {
      const { combo } = setup();
      const { e, stop } = key(k);
      combo.keydown(e);
      expect(e.defaultPrevented, k).toBe(true);
      expect(stop, k).toHaveBeenCalled();
    }
  });

  it("claims Enter also when there is nothing to pick", () => {
    const { combo, onpick, onclose } = setup();
    combo.type("a,b");
    const { e, stop } = key("Enter");
    combo.keydown(e);
    expect(e.defaultPrevented).toBe(true);
    expect(stop).toHaveBeenCalled();
    expect(onpick).not.toHaveBeenCalled();
    expect(onclose).not.toHaveBeenCalled();
  });

  it("does not pick on an Enter that repeats", () => {
    const { combo, onpick } = setup();
    const { e } = key("Enter", { repeat: true });
    combo.keydown(e);
    expect(e.defaultPrevented).toBe(true);
    expect(onpick).not.toHaveBeenCalled();
  });

  it("keeps the other keys of the box away from what is around it, without cancelling them", () => {
    for (const k of ["ArrowLeft", "ArrowRight", "Home", "End", "a", " "]) {
      const { combo } = setup();
      const { e, stop } = key(k);
      combo.keydown(e);
      expect(e.defaultPrevented, k).toBe(false);
      expect(stop, k).toHaveBeenCalled();
    }
  });

  it("does nothing on the keys of a composition, and keeps them from what is around it", () => {
    const { combo, onpick, onclose, active } = setup();
    // Esc cancels the word being composed: it must not close a panel around the box.
    for (const k of ["Enter", "Escape", "ArrowDown", "Tab"]) {
      const { e, stop } = key(k, { isComposing: true });
      combo.keydown(e);
      expect(e.defaultPrevented, k).toBe(false);
      expect(stop, k).toHaveBeenCalled();
    }
    expect(onpick).not.toHaveBeenCalled();
    expect(onclose).not.toHaveBeenCalled();
    expect(active()).toBe("Offer");
  });

  it("leaves shortcuts to the page", () => {
    const { combo } = setup();
    for (const { e, stop } of [
      key("k", { metaKey: true }),
      key("k", { ctrlKey: true }),
    ]) {
      combo.keydown(e);
      expect(e.defaultPrevented).toBe(false);
      expect(stop).not.toHaveBeenCalled();
    }
  });

  it("lets Tab go on, and closes as left even if the focus stays", () => {
    vi.useFakeTimers();
    const { combo, onclose } = setup();
    const { e, stop } = key("Tab");
    combo.keydown(e);
    expect(e.defaultPrevented).toBe(false);
    expect(stop).not.toHaveBeenCalled();
    expect(onclose).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(onclose.mock.calls).toEqual([["away"]]);
  });

  it("says nothing once it is gone", () => {
    vi.useFakeTimers();
    const { combo, onclose } = setup();
    combo.keydown(key("Tab").e);
    combo.destroy();
    vi.runAllTimers();
    combo.away();
    expect(onclose).not.toHaveBeenCalled();
  });
});
