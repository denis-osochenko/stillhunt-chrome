// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { tick } from "svelte";
import { describe, expect, it, vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import type { Detail, DetailChange } from "@/tracker/details";
import {
  LIST,
  OFFLINE_TEXT,
  VIEW_ONLY_TEXT,
  deferred,
  detailsSnap,
  done,
  gone,
  queued,
  settle,
  viewOnly,
} from "@@/test/helpers/details-editor";
import { must } from "@@/test/helpers/must";
import { renderSection } from "@@/test/helpers/services";
import DetailsSection from "./DetailsSection.svelte";

type Answer = WriteOutcome | Promise<WriteOutcome>;

function mount(
  snapshot: TrackerSnapshot = detailsSnap(),
  props: Record<string, unknown> = {},
) {
  const answers: Answer[] = [];
  const rpc = vi.fn<(method: string, params: unknown) => Promise<unknown>>(
    async () => answers.shift() ?? done(),
  );
  const view = renderSection(DetailsSection, { snapshot, rpc, ...props });
  return {
    ...view,
    rpc,
    answer: (a: Answer) => answers.push(a),
    changes: () =>
      rpc.mock.calls.map((c) => (c[1] as { change: DetailChange }).change),
    async push(s: TrackerSnapshot) {
      await (view.rerender as (p: object) => Promise<void>)({ snapshot: s });
      await settle();
    },
  };
}

const box = (name: string) =>
  screen.getByRole("textbox", { name }) as HTMLInputElement;
const names = () =>
  screen.queryAllByRole("textbox", { name: "Name" }) as HTMLInputElement[];
const nameOf = (value: string) => must(names().find((i) => i.value === value));
const button = (name: string) => screen.getByRole("button", { name });
const status = () => screen.getByRole("status").textContent;
/** The section's own alert line, after the rows' ones. */
const alertLine = () => must(screen.getAllByRole("alert").at(-1)).textContent;
const rowAlert = (input: HTMLInputElement) =>
  must(
    document.getElementById(must(input.getAttribute("aria-describedby"))),
  ) as HTMLElement;

async function type(input: HTMLInputElement, text: string) {
  input.focus();
  await fireEvent.input(input, { target: { value: text } });
}
async function click(name: string) {
  await fireEvent.click(button(name));
  await settle();
}
async function enter(input: HTMLInputElement) {
  const passed = await fireEvent.keyDown(input, { key: "Enter" });
  await settle();
  return passed;
}

describe("DetailsSection", () => {
  it("has the heading “My details” and both description paragraphs word for word", () => {
    mount();
    expect(screen.getByRole("heading", { name: "My details" })).toBeTruthy();
    const paragraphs = [...document.querySelectorAll("p")].map((p) =>
      must(p.textContent).replace(/\s+/g, " ").trim(),
    );
    expect(paragraphs).toContain(
      "Save what you paste often and copy it from the popup. A detail without a value stays out of the popup.",
    );
    expect(paragraphs).toContain(
      "Kept in the My details tab of your sheet, so anyone you share the sheet with can read them.",
    );
  });

  it("labels the fields “Name” and “GitHub value”, a new row's value “Value”, and the bin “Remove GitHub”", async () => {
    mount();
    expect(names().map((i) => i.value)).toEqual(LIST.map((d) => d.name));
    expect(box("GitHub value").value).toBe("alex");
    expect(button("Remove GitHub")).toBeTruthy();
    expect(box("GitHub value").maxLength).toBe(500);
    expect(must(names()[0]).maxLength).toBe(40);
    await click("Add a detail");
    expect(box("Value").value).toBe("");
    expect(button("Remove new detail")).toBeTruthy();
  });

  it("shows the placeholder “Not set” for an empty value and one pair of column headings", () => {
    mount();
    expect(box("Website value").placeholder).toBe("Not set");
    expect(box("Website value").value).toBe("");
    const headings = document.querySelectorAll('[aria-hidden="true"] > span');
    expect([...headings].map((h) => h.textContent)).toEqual(["Name", "Value"]);
  });

  it("saves on blur and on Enter, and shows “GitHub saved.” in the role=status line", async () => {
    const { rpc } = mount();
    const value = box("GitHub value");
    await type(value, "alexk");
    value.blur();
    await settle();
    expect(rpc).toHaveBeenCalledWith("tracker.changeDetails", {
      change: { kind: "setValue", name: "GitHub", value: "alexk" },
    });
    expect(status()).toBe("GitHub saved.");

    await type(value, "alex2");
    // Not passed on: nothing to submit, and the field keeps the focus.
    expect(await enter(value)).toBe(false);
    expect(document.activeElement).toBe(value);
    expect(rpc).toHaveBeenLastCalledWith("tracker.changeDetails", {
      change: { kind: "setValue", name: "GitHub", value: "alex2" },
    });
    value.blur();
    await settle();
    expect(rpc).toHaveBeenCalledTimes(2);
  });

  it("shows “Give this detail a name.” in a role=alert under the row, tied to the input by aria-describedby, with aria-invalid", async () => {
    const { rpc } = mount();
    const name = nameOf("GitHub");
    expect(name.getAttribute("aria-invalid")).toBeNull();
    await type(name, "");
    await enter(name);
    const line = rowAlert(name);
    expect(line.getAttribute("role")).toBe("alert");
    expect(line.textContent).toBe("Give this detail a name.");
    expect(must(name.closest("[data-row]")).contains(line)).toBe(true);
    expect(name.getAttribute("aria-invalid")).toBe("true");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("shows ““GitHub” is already in the list.” and sends nothing; the typed text stays", async () => {
    const { rpc } = mount();
    const name = nameOf("LinkedIn");
    await type(name, "github");
    await enter(name);
    expect(rowAlert(name).textContent).toBe("“GitHub” is already in the list.");
    expect(name.value).toBe("github");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("shows ““GitHub” is no longer in your sheet.” in the section's alert line when the change is refused", async () => {
    const m = mount();
    m.answer(gone("GitHub"));
    const value = box("GitHub value");
    await type(value, "x");
    await enter(value);
    expect(alertLine()).toBe("“GitHub” is no longer in your sheet.");
  });

  it("renders the status and alert lines when they are empty", () => {
    mount();
    expect(status()).toBe("");
    // One per row, then the section's.
    expect(screen.getAllByRole("alert")).toHaveLength(LIST.length + 1);
    expect(alertLine()).toBe("");
  });

  it("Add a detail appends a row and focuses its Name", async () => {
    const { rpc } = mount();
    await click("Add a detail");
    expect(names()).toHaveLength(LIST.length + 1);
    expect(document.activeElement).toBe(names().at(-1));
    expect(rpc).not.toHaveBeenCalled();
  });

  it("drops an empty new row when it is left, also for Add a detail and its own bin", async () => {
    const { rpc } = mount();
    await click("Add a detail");
    must(names().at(-1)).blur();
    await settle();
    expect(names()).toHaveLength(LIST.length);

    await click("Add a detail");
    await click("Add a detail");
    expect(names()).toHaveLength(LIST.length + 1);
    expect(document.activeElement).toBe(names().at(-1));

    await click("Remove new detail");
    expect(names()).toHaveLength(LIST.length);
    expect(document.activeElement).toBe(button("Add a detail"));
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("moves to the next row's Name after the bin of a row not written yet", async () => {
    mount();
    await click("Add a detail");
    await type(must(names().at(-1)), "GitHub");
    await click("Add a detail");
    await type(must(names().at(-1)), "Blog");
    // The first new row refused its name (taken), so it is still unwritten; its bin is third from the end.
    await fireEvent.click(must(screen.getAllByRole("button").at(-3)));
    await settle();
    expect(document.activeElement).toBe(nameOf("Blog"));
  });

  it("keeps a mousedown on the bin, Add and Undo from blurring a field", async () => {
    mount();
    expect(await fireEvent.mouseDown(button("Remove GitHub"))).toBe(false);
    expect(await fireEvent.mouseDown(button("Add a detail"))).toBe(false);
    await click("Remove GitHub");
    expect(await fireEvent.mouseDown(button("Undo"))).toBe(false);
  });

  it("commits the field being edited before the bin of another row, and keeps the Undo offer", async () => {
    const m = mount();
    await type(box("LinkedIn value"), "in/new");
    await click("Remove GitHub");
    expect(m.changes().map((c) => c.kind)).toEqual(["setValue", "remove"]);
    expect(button("Undo")).toBeTruthy();
  });

  it("Remove hides the row, shows “GitHub removed.” and moves focus to Undo; Undo restores it and focuses its Name", async () => {
    const m = mount();
    await click("Remove GitHub");
    expect(names().map((i) => i.value)).toEqual(["LinkedIn", "Website"]);
    expect(status()).toBe("GitHub removed.");
    const undo = button("Undo");
    expect(document.activeElement).toBe(undo);
    expect(screen.getByRole("status").contains(undo)).toBe(false);
    await click("Undo");
    expect(m.changes().at(-1)?.kind).toBe("restore");
    expect(names().map((i) => i.value)).toEqual(LIST.map((d) => d.name));
    expect(document.activeElement).toBe(nameOf("GitHub"));
  });

  it("keeps the focus on Undo when the restore fails", async () => {
    const m = mount();
    await click("Remove GitHub");
    m.answer(viewOnly());
    await click("Undo");
    expect(alertLine()).toBe(VIEW_ONLY_TEXT);
    expect(document.activeElement).toBe(button("Undo"));
  });

  it("focuses the row's Name when its removal fails and it comes back", async () => {
    const m = mount();
    const answer = deferred<WriteOutcome>();
    m.answer(answer.promise);
    await click("Remove GitHub");
    expect(document.activeElement).toBe(button("Undo"));
    answer.resolve(viewOnly());
    await settle();
    expect(document.activeElement).toBe(nameOf("GitHub"));
  });

  it("moves the focus to the row in its place when a load drops the focused row", async () => {
    const m = mount();
    box("GitHub value").focus();
    await m.push(
      detailsSnap({
        loadedAt: 2,
        details: LIST.filter((d) => d.name !== "GitHub"),
      }),
    );
    await tick();
    expect(document.activeElement).toBe(nameOf("Website"));
  });

  it("a queued change shows the Not saved yet text", async () => {
    const m = mount();
    m.answer(queued());
    const value = box("GitHub value");
    await type(value, "x");
    await enter(value);
    expect(status()).toBe(OFFLINE_TEXT);
  });

  it("read-only: names and values as text, “Not set” for an empty value, no input and no button", () => {
    mount(detailsSnap({ readOnly: true }));
    const terms = [...document.querySelectorAll("dt")].map(
      (e) => e.textContent,
    );
    const values = [...document.querySelectorAll("dd")].map((e) =>
      e.textContent?.trim(),
    );
    expect(terms).toEqual(["LinkedIn", "GitHub", "Website"]);
    expect(values).toEqual(["in/alex", "alex", "Not set"]);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.getByRole("status")).toBeTruthy();
    expect(screen.getByRole("alert")).toBeTruthy();
  });

  it("keeps the alert line's message when the snapshot turns read-only", async () => {
    const m = mount();
    m.answer(viewOnly());
    const value = box("GitHub value");
    await type(value, "x");
    await enter(value);
    await m.push(detailsSnap({ readOnly: true, loadedAt: 2 }));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(alertLine()).toBe(VIEW_ONLY_TEXT);
  });

  it("shows the six predefined names for a snapshot without details", () => {
    const bare = detailsSnap();
    delete bare.details;
    mount(bare);
    expect(names().map((i) => i.value)).toEqual([
      "Full name",
      "Email",
      "Phone",
      "LinkedIn",
      "GitHub",
      "Website",
    ]);
  });

  it("shows a markup-like name as text in its field and in the remove button's name", () => {
    const name = '<img src=x onerror="a()">';
    const details: Detail[] = [{ name, value: "v", row: 2 }];
    mount(detailsSnap({ details }));
    expect(must(names()[0]).value).toBe(name);
    expect(button(`Remove ${name}`)).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
  });

  it("focus scrolls and focuses the heading and calls onfocused", async () => {
    const scroll = vi.spyOn(HTMLElement.prototype, "scrollIntoView");
    const onfocused = vi.fn();
    mount(detailsSnap(), { focus: true, onfocused });
    await tick();
    const heading = screen.getByRole("heading", { name: "My details" });
    expect(document.activeElement).toBe(heading);
    expect(scroll).toHaveBeenCalledWith({ block: "start" });
    expect(onfocused).toHaveBeenCalledOnce();
    scroll.mockRestore();
  });
});
