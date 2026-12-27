// @vitest-environment happy-dom
import { fireEvent, screen, within } from "@testing-library/svelte";
import { tick } from "svelte";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { MemoryBackend } from "@/backends/memory";
import type { TrackerBackend } from "@/backends/types";
import { TrackerError, type TrackerErrorCode } from "@/errors";
import { onSnapshot, type TrackerSnapshot } from "@/service/contract/snapshot";
import type { DetailChange } from "@/tracker/details";
import type { Cell } from "@/tracker/parse";
import { must } from "@@/test/helpers/must";
import { renderSection } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import { seeded, serviceFor } from "@@/test/helpers/tracker-service";
import { until } from "@@/test/helpers/until";
import DetailsSection from "./DetailsSection.svelte";

const TAB: Cell[][] = [
  ["Name", "Value", "Note"],
  ["Phone", "+48", "kept"],
  ["GitHub", "g", ""],
  ["Website", "", ""],
];

/** The section over the real service and a memory tracker; `fail` makes every change, or the first few, fail with a code. */
async function mount(
  details: Cell[][] | undefined = structuredClone(TAB),
  opts: { canEdit?: boolean } = {},
) {
  const memory: MemoryBackend = await seeded();
  const tab = (rows: Cell[][]) => {
    memory.doc = {
      ...memory.doc,
      tables: { ...memory.doc.tables, details: rows },
    };
  };
  if (details) tab(details);
  let fail: TrackerErrorCode | null = null;
  let times = 0;
  let gate: Promise<void> | null = null;
  let tries = 0;
  const backend = new Proxy(memory as TrackerBackend, {
    get(target, prop) {
      const v = Reflect.get(target, prop) as unknown;
      if (typeof v !== "function") return v;
      return async (...args: unknown[]) => {
        if (prop === "changeDetail") {
          tries++;
          await gate;
          if (fail !== null && times-- > 0) throw new TrackerError(fail);
        }
        return (v as (...a: unknown[]) => unknown).apply(target, args);
      };
    },
  });
  // Access is stored for the connected tracker.
  await fakeBrowser.storage.sync.set({
    "sh:backend": { type: "google-sheets", sheetId: "m1", sheetName: "Mem" },
  });
  const service = serviceFor(backend, undefined, opts);
  const changes: DetailChange[] = [];
  const rpc = vi.fn(async (method: string, params: unknown) => {
    expect(method).toBe("tracker.changeDetail");
    const write = params as { change: DetailChange };
    changes.push(write.change);
    return service.write({ type: "changeDetail", ...write });
  });
  const view = renderSection(DetailsSection as never, {
    snapshot: await service.load(),
    rpc,
  });
  const stop = onSnapshot(
    (snapshot) => void view.rerender({ snapshot } as never),
  );
  return {
    ...view,
    service,
    changes,
    tab,
    stop,
    /** Until the backend has been asked for a change. */
    started: () => until(() => expect(tries).toBeGreaterThan(0)),
    stored: () => memory.doc.tables.details ?? [],
    failWith: (code: TrackerErrorCode | null, first = Infinity) => {
      fail = code;
      times = first;
    },
    hold: () => {
      let release!: () => void;
      gate = new Promise((r) => (release = r));
      return () => {
        gate = null;
        release();
      };
    },
  };
}

const names = () =>
  screen.getAllByLabelText<HTMLInputElement>("Name").map((i) => i.value);
const field = (label: string) =>
  screen.getByLabelText<HTMLInputElement>(label, { exact: true });
const nameField = (value: string) =>
  must(
    screen
      .getAllByLabelText<HTMLInputElement>("Name")
      .find((i) => i.value === value),
  );
const button = (name: string) => screen.getByRole("button", { name });
const line = () => screen.getByRole("status").textContent;
const said = (text: string) => until(() => expect(line()).toBe(text));
const alerts = () =>
  screen
    .getAllByRole("alert")
    .map((a) => a.textContent)
    .filter(Boolean);

/** Types into a field and moves focus on, as Tab or a click elsewhere does. */
async function edit(input: HTMLInputElement, text: string, to?: HTMLElement) {
  input.focus();
  await fireEvent.input(input, { target: { value: text } });
  if (to) to.focus();
  else input.blur();
  await tick();
}

describe("DetailsSection", () => {
  beforeEach(() => fakeBrowser.reset());

  it("lists the details in sheet order, with their own field names", async () => {
    const m = await mount();
    expect(names()).toEqual(["Phone", "GitHub", "Website"]);
    expect(field("Phone value").value).toBe("+48");
    expect(field("Website value").placeholder).toBe("Not set");
    expect(button("Remove GitHub")).toBeTruthy();
    expect(
      screen.getByText(/^Save what you paste often and copy/),
    ).toBeTruthy();
    expect(screen.getByText(/so anyone you share the sheet/)).toBeTruthy();
    expect(m.changes).toEqual([]);
    m.stop();
  });

  it("shows the predefined names while the tab is missing, and the first change creates it", async () => {
    const m = await mount(undefined);
    // `undefined` takes the default table: drop the tab again.
    m.tab([]);
    await m.service.load();
    await until(() => expect(names()).toHaveLength(6));
    expect(m.stored()).toEqual([]);
    await edit(field("Email value"), "a@b.example");
    await said("Email saved.");
    expect(m.stored()).toHaveLength(7);
    expect(m.stored()[2]).toEqual(["Email", "a@b.example"]);
    m.stop();
  });

  describe("saving", () => {
    it("a value is saved when its field is left, and only then", async () => {
      const m = await mount();
      const value = field("GitHub value");
      value.focus();
      await fireEvent.input(value, {
        target: { value: " https://g.example " },
      });
      expect(m.changes).toEqual([]);
      value.blur();
      await said("GitHub saved.");
      expect(m.changes).toEqual([
        { kind: "setValue", name: "GitHub", value: "https://g.example" },
      ]);
      expect(m.stored()[2]).toEqual(["GitHub", "https://g.example", ""]);
      expect(field("GitHub value").value).toBe("https://g.example");
      m.stop();
    });

    it("Enter saves and keeps the focus; leaving afterwards writes nothing more", async () => {
      const m = await mount();
      const value = field("Phone value");
      value.focus();
      await fireEvent.input(value, { target: { value: "007" } });
      await fireEvent.keyDown(value, { key: "Enter", isComposing: true });
      expect(m.changes).toEqual([]);
      await fireEvent.keyDown(value, { key: "Enter" });
      await said("Phone saved.");
      expect(document.activeElement).toBe(value);
      value.blur();
      await tick();
      expect(m.changes).toHaveLength(1);
      m.stop();
    });

    it("text that says the same is not a change", async () => {
      const m = await mount();
      await edit(field("Phone value"), " +48 ");
      expect(field("Phone value").value).toBe("+48");
      await edit(nameField("Phone"), "Phone ");
      expect(m.changes).toEqual([]);
      m.stop();
    });

    it("a new name keeps the row and its focus, and relabels it", async () => {
      const m = await mount();
      const value = field("GitHub value");
      await edit(nameField("GitHub"), "Code", value);
      await said("Code saved.");
      expect(document.activeElement).toBe(value);
      expect(field("Code value")).toBe(value);
      expect(m.stored()[2]?.[0]).toBe("Code");
      m.stop();
    });

    it("changes made while one is on its way are all written, in order", async () => {
      const m = await mount();
      const release = m.hold();
      await edit(nameField("GitHub"), "Code");
      await edit(field("Code value"), "c");
      await edit(field("Phone value"), "1");
      expect(names()).toEqual(["Phone", "Code", "Website"]);
      expect(field("Code value").value).toBe("c");
      release();
      await said("Phone saved.");
      expect(m.changes.map((c) => c.kind)).toEqual([
        "rename",
        "setValue",
        "setValue",
      ]);
      expect(m.stored()).toEqual([
        ["Name", "Value", "Note"],
        ["Phone", "1", "kept"],
        ["Code", "c", ""],
        ["Website", "", ""],
      ]);
      m.stop();
    });

    it("every change reaches the worker when its field is left, while the first is still being written", async () => {
      const m = await mount();
      const release = m.hold();
      await edit(field("Phone value"), "1");
      await edit(field("Website value"), "w");
      await edit(nameField("GitHub"), "Code");
      await edit(field("Code value"), "c");
      expect(m.changes).toEqual([
        { kind: "setValue", name: "Phone", value: "1" },
        { kind: "setValue", name: "Website", value: "w" },
        { kind: "rename", name: "GitHub", to: "Code" },
        { kind: "setValue", name: "Code", value: "c" },
      ]);
      // The page is closed before the first answer.
      m.stop();
      m.unmount();
      release();
      await until(() =>
        expect(m.stored()).toEqual([
          ["Name", "Value", "Note"],
          ["Phone", "1", "kept"],
          ["Code", "c", ""],
          ["Website", "w", ""],
        ]),
      );
    });

    it("what is still in a field when the section goes away is saved", async () => {
      const m = await mount();
      await fireEvent.input(field("Phone value"), { target: { value: "9" } });
      m.stop();
      m.unmount();
      await until(() => expect(m.stored()[1]?.[1]).toBe("9"));
    });
  });

  describe("errors", () => {
    it.each([
      [" ", "Give this detail a name."],
      ["phone", "“Phone” is already in the list."],
      ["x".repeat(41), "A name can have up to 40 characters."],
    ])("the name %j is refused under the row", async (name, message) => {
      const m = await mount();
      const input = nameField("GitHub");
      await edit(input, name);
      expect(alerts()).toEqual([message]);
      expect(input.value).toBe(name);
      expect(input.getAttribute("aria-invalid")).toBe("true");
      expect(
        document.getElementById(must(input.getAttribute("aria-describedby")))
          ?.textContent,
      ).toBe(message);
      // Nothing of the row is written until the name is fixed.
      await edit(field("GitHub value"), "new");
      expect(m.changes).toEqual([]);
      await edit(input, "Code");
      await until(() => expect(m.stored()[2]).toEqual(["Code", "new", ""]));
      expect(alerts()).toEqual([]);
      m.stop();
    });

    it("a value that is too long is refused, whole text kept", async () => {
      const m = await mount();
      await edit(field("Phone value"), "1".repeat(501));
      expect(alerts()).toEqual(["A value can have up to 500 characters."]);
      expect(field("Phone value").value).toHaveLength(501);
      expect(m.changes).toEqual([]);
      m.stop();
    });

    it("a name that was used in the sheet meanwhile keeps the typed text", async () => {
      const m = await mount();
      m.tab([...structuredClone(TAB), ["Code", "", ""]]);
      await edit(nameField("GitHub"), "code");
      await until(() =>
        expect(alerts()).toEqual(["“Code” is already in the list."]),
      );
      expect(names()).toEqual(["Phone", "code", "Website", "Code"]);
      expect(m.stored()[2]?.[0]).toBe("GitHub");
      m.stop();
    });

    it("a detail that is gone from the sheet: says so and shows the current list", async () => {
      const m = await mount();
      m.tab([TAB[0] as Cell[], ["Phone", "2", ""]]);
      await edit(field("GitHub value"), "new");
      await said("“GitHub” is no longer in your sheet.");
      await until(() => expect(names()).toEqual(["Phone"]));
      expect(field("Phone value").value).toBe("2");
      expect(m.stored()).toHaveLength(2);
      m.stop();
    });

    it("says so too when the list changes under text that is not saved yet", async () => {
      const m = await mount();
      const value = field("GitHub value");
      value.focus();
      await fireEvent.input(value, { target: { value: "new" } });
      m.tab([TAB[0] as Cell[], ["Phone", "2", ""]]);
      await m.service.load();
      await said("“GitHub” is no longer in your sheet.");
      expect(m.changes).toEqual([]);
      m.stop();
    });

    it("a refused write shows the reason and keeps the text to try again", async () => {
      const m = await mount();
      m.failWith("Forbidden");
      await edit(field("Phone value"), "1");
      await until(() =>
        expect(line()).toMatch(/^Could not save: Google refused/),
      );
      expect(field("Phone value").value).toBe("1");
      m.failWith(null);
      field("Phone value").focus();
      field("Phone value").blur();
      await said("Phone saved.");
      expect(m.stored()[1]?.[1]).toBe("1");
      m.stop();
    });

    it("a change refused because the sheet became view-only is reported next to the plain text", async () => {
      const m = await mount(undefined, { canEdit: false });
      expect(line()).toBe("");
      m.failWith("Forbidden");
      await edit(field("Phone value"), "1");
      await said("Could not save: This spreadsheet is view-only.");
      await until(() =>
        expect(screen.queryAllByRole("textbox")).toHaveLength(0),
      );
      expect(line()).toBe("Could not save: This spreadsheet is view-only.");
      expect(screen.queryAllByRole("button")).toHaveLength(0);
      expect(
        screen.getAllByRole("listitem").map((i) => i.textContent?.trim()),
      ).toContainEqual(expect.stringMatching(/^Phone\s*\+48$/));
      m.stop();
    });

    it("a value typed over one that then fails stays, and is the one saved", async () => {
      const m = await mount();
      m.failWith("Forbidden");
      const release = m.hold();
      await edit(field("Phone value"), "1");
      await edit(field("Phone value"), "2");
      release();
      await until(() => expect(line()).toMatch(/^Could not save/));
      await until(() => expect(field("Phone value").value).toBe("2"));
      m.failWith(null);
      field("Phone value").focus();
      field("Phone value").blur();
      await said("Phone saved.");
      expect(m.stored()[1]?.[1]).toBe("2");
      m.stop();
    });

    it("a refused new name takes back the value sent after it, and no other row gets it", async () => {
      const m = await mount();
      m.tab([...structuredClone(TAB), ["Code", "theirs", ""]]);
      const release = m.hold();
      await edit(nameField("GitHub"), "Code");
      await edit(field("Code value"), "mine");
      release();
      await until(() =>
        expect(alerts()).toEqual(["“Code” is already in the list."]),
      );
      await m.service.load();
      expect(m.stored()).toEqual([...TAB, ["Code", "theirs", ""]]);
      // Fixed, the row sends both again.
      const mine = must(
        screen
          .getAllByLabelText<HTMLInputElement>("Name")
          .find((i) => i.getAttribute("aria-invalid") === "true"),
      );
      await edit(mine, "Repo");
      await said("Repo saved.");
      await until(() => expect(m.stored()[2]).toEqual(["Repo", "mine", ""]));
      expect(m.stored().at(-1)).toEqual(["Code", "theirs", ""]);
      m.stop();
    });

    it("a write that cannot reach Google waits, and the list shows it", async () => {
      const m = await mount();
      m.failWith("Offline");
      await edit(field("Phone value"), "1");
      await until(() =>
        expect(line()).toMatch(/^Not saved yet .*will be saved/),
      );
      expect(field("Phone value").value).toBe("1");
      expect(m.stored()[1]?.[1]).toBe("+48");
      m.stop();
    });

    it("a worker that does not answer is reported", async () => {
      const view = renderSection(DetailsSection as never, {
        snapshot: settingsSnap(),
        rpc: vi.fn(async () => {
          throw new Error("no answer");
        }),
      });
      await edit(field("Phone value"), "1");
      await said("Something went wrong. Try again.");
      expect(field("Phone value").value).toBe("1");
      view.unmount();
    });
  });

  describe("adding", () => {
    it("a new row starts in its Name; nothing is written until it has one", async () => {
      const m = await mount();
      await fireEvent.click(button("Add a detail"));
      await until(() => expect(names()).toHaveLength(4));
      const name = must(screen.getAllByLabelText("Name").at(-1));
      await until(() => expect(document.activeElement).toBe(name));
      const value = field("Value");
      value.focus();
      await tick();
      expect(alerts()).toEqual([]);
      expect(m.changes).toEqual([]);
      await edit(value, "0", name);
      await edit(name as HTMLInputElement, "Fax", value);
      await said("Fax saved.");
      expect(field("Fax value")).toBe(value);
      expect(document.activeElement).toBe(value);
      expect(m.stored().at(-1)).toEqual(["Fax", "0"]);
      m.stop();
    });

    it("left empty it disappears; Add twice makes one row", async () => {
      const m = await mount();
      await fireEvent.click(button("Add a detail"));
      await until(() => expect(names()).toHaveLength(4));
      await fireEvent.click(button("Add a detail"));
      await until(() =>
        expect(document.activeElement?.getAttribute("aria-label")).toBe("Name"),
      );
      expect(names()).toHaveLength(4);
      button("Add a detail").focus();
      await until(() => expect(names()).toHaveLength(3));
      expect(m.changes).toEqual([]);
      m.stop();
    });

    it("a value without a name is asked for one, and its bin drops the row", async () => {
      const m = await mount();
      await fireEvent.click(button("Add a detail"));
      await edit(await screen.findByLabelText("Value", { exact: true }), "v");
      expect(alerts()).toEqual(["Give this detail a name."]);
      await fireEvent.click(button("Remove"));
      await until(() => expect(names()).toHaveLength(3));
      await until(() =>
        expect(document.activeElement).toBe(button("Add a detail")),
      );
      expect(m.changes).toEqual([]);
      m.stop();
    });

    it("a row the sheet refuses comes back as a new row with its text", async () => {
      const m = await mount();
      m.tab([...structuredClone(TAB), ["Fax", "old", ""]]);
      const release = m.hold();
      await fireEvent.click(button("Add a detail"));
      const value = await screen.findByLabelText("Value", { exact: true });
      await edit(
        must(screen.getAllByLabelText<HTMLInputElement>("Name").at(-1)),
        "FAX",
        value,
      );
      await edit(value as HTMLInputElement, "typed meanwhile");
      release();
      await until(() =>
        expect(alerts()).toEqual(["“Fax” is already in the list."]),
      );
      expect(names()).toEqual(["Phone", "GitHub", "Website", "Fax", "FAX"]);
      expect(field("Fax value").value).toBe("old");
      expect(field("Value").value).toBe("typed meanwhile");
      await m.service.load();
      expect(m.stored()).toEqual([...TAB, ["Fax", "old", ""]]);
      m.stop();
    });
  });

  describe("removing", () => {
    it("takes the detail out at once and moves focus to Undo, which puts it back", async () => {
      const m = await mount();
      const release = m.hold();
      await fireEvent.click(button("Remove Phone"));
      expect(names()).toEqual(["GitHub", "Website"]);
      expect(line()).toBe("Phone removed.");
      await until(() => expect(document.activeElement).toBe(button("Undo")));
      release();
      await until(() => expect(m.stored()).toHaveLength(3));
      await fireEvent.click(button("Undo"));
      expect(names()).toEqual(["Phone", "GitHub", "Website"]);
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
      await until(() =>
        expect(document.activeElement).toBe(nameField("Phone")),
      );
      await said("Phone restored.");
      expect(m.stored()).toEqual(TAB);
      m.stop();
    });

    it("Undo pressed before the removal is written still ends with the row in place", async () => {
      const m = await mount();
      const release = m.hold();
      await fireEvent.click(button("Remove GitHub"));
      await fireEvent.click(button("Undo"));
      release();
      await said("GitHub restored.");
      expect(m.changes.map((c) => c.kind)).toEqual(["remove", "restore"]);
      expect(m.stored()).toEqual(TAB);
      m.stop();
    });

    it("Undo pressed before the answer, and a value after it, survive closing the page", async () => {
      const m = await mount();
      const release = m.hold();
      await fireEvent.click(button("Remove Phone"));
      await m.started();
      await fireEvent.click(button("Undo"));
      await edit(field("Phone value"), "1");
      expect(m.changes.map((c) => c.kind)).toEqual([
        "remove",
        "restore",
        "setValue",
      ]);
      m.stop();
      m.unmount();
      release();
      // The row comes back whole: the note is in a column the page never sees.
      await until(() => expect(m.stored()[1]).toEqual(["Phone", "1", "kept"]));
      expect(m.stored()).toHaveLength(4);
    });

    it("Undo of a removal that is then refused leaves the row and says why", async () => {
      const m = await mount();
      m.failWith("Forbidden");
      const release = m.hold();
      await fireEvent.click(button("Remove GitHub"));
      await m.started();
      await fireEvent.click(button("Undo"));
      release();
      await until(() => expect(line()).toMatch(/^Could not save/));
      m.failWith(null);
      await m.service.load();
      expect(names()).toEqual(["Phone", "GitHub", "Website"]);
      expect(line()).toMatch(/^Could not save/);
      expect(m.stored()).toEqual(TAB);
      m.stop();
    });

    it("the bin of another row, clicked straight from an edited field, saves the edit and keeps Undo", async () => {
      const m = await mount();
      const value = field("Phone value");
      const bin = button("Remove GitHub");
      value.focus();
      await fireEvent.input(value, { target: { value: "1" } });
      await fireEvent.pointerDown(bin);
      bin.focus();
      await fireEvent.pointerUp(bin);
      await fireEvent.click(bin);
      await until(() => expect(m.stored()).toHaveLength(3));
      // The button is up, and everything that waited for the click has run.
      await new Promise((r) => setTimeout(r));
      await m.service.load();
      expect(m.changes).toEqual([
        { kind: "setValue", name: "Phone", value: "1" },
        { kind: "remove", name: "GitHub" },
      ]);
      expect(line()).toBe("GitHub removed.");
      expect(document.activeElement).toBe(button("Undo"));
      await fireEvent.click(button("Undo"));
      await said("GitHub restored.");
      expect(m.stored()).toEqual([
        ["Name", "Value", "Note"],
        ["Phone", "1", "kept"],
        ["GitHub", "g", ""],
        ["Website", "", ""],
      ]);
      m.stop();
    });

    it("a value that fails after its row was removed does not end Undo", async () => {
      const m = await mount();
      const release = m.hold();
      m.failWith("Forbidden", 1);
      await edit(field("Phone value"), "1");
      await m.started();
      await fireEvent.click(button("Remove Phone"));
      release();
      await until(() => expect(line()).toMatch(/^Could not save/));
      await until(() => expect(m.stored()).toHaveLength(3));
      expect(names()).toEqual(["GitHub", "Website"]);
      expect(button("Undo")).toBeTruthy();
      m.stop();
    });

    it("the bin of the edited row itself drops the text and keeps Undo", async () => {
      const m = await mount();
      const value = field("GitHub value");
      const bin = button("Remove GitHub");
      value.focus();
      await fireEvent.input(value, { target: { value: "x" } });
      await fireEvent.pointerDown(bin);
      bin.focus();
      await fireEvent.pointerUp(bin);
      await fireEvent.click(bin);
      await until(() => expect(m.stored()).toHaveLength(3));
      await new Promise((r) => setTimeout(r));
      expect(m.changes).toEqual([{ kind: "remove", name: "GitHub" }]);
      expect(button("Undo")).toBeTruthy();
      m.stop();
    });

    it("the next change ends Undo", async () => {
      const m = await mount();
      await fireEvent.click(button("Remove GitHub"));
      await edit(field("Phone value"), "1");
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
      await said("Phone saved.");
      m.stop();
    });

    it("text that was not saved goes with the row", async () => {
      const m = await mount();
      await fireEvent.input(field("GitHub value"), { target: { value: "x" } });
      await fireEvent.click(button("Remove GitHub"));
      await until(() => expect(m.stored()).toHaveLength(3));
      expect(m.changes).toEqual([{ kind: "remove", name: "GitHub" }]);
      m.stop();
    });

    it("a removal that waits is said to, and Undo takes it out of the queue", async () => {
      const m = await mount();
      m.failWith("Offline");
      await fireEvent.click(button("Remove GitHub"));
      await until(() => expect(line()).toMatch(/^Not saved yet/));
      await fireEvent.click(button("Undo"));
      await said("GitHub restored.");
      expect(names()).toEqual(["Phone", "GitHub", "Website"]);
      m.failWith(null);
      await m.service.retry();
      expect(m.stored()).toEqual(TAB);
      m.stop();
    });

    it("Undo of a waiting removal that was written meanwhile puts the row back", async () => {
      const m = await mount();
      m.failWith("Offline");
      await fireEvent.click(button("Remove GitHub"));
      await until(() => expect(line()).toMatch(/^Not saved yet/));
      m.failWith(null);
      await m.service.retry();
      expect(m.stored()).toHaveLength(3);
      await fireEvent.click(button("Undo"));
      await said("GitHub restored.");
      expect(m.stored().map((r) => r[0])).toEqual([
        "Name",
        "Phone",
        "GitHub",
        "Website",
      ]);
      m.stop();
    });

    it("a refused removal brings the row back, without Undo", async () => {
      const m = await mount();
      m.failWith("Forbidden");
      await fireEvent.click(button("Remove GitHub"));
      await until(() => expect(line()).toMatch(/^Could not save/));
      expect(names()).toEqual(["Phone", "GitHub", "Website"]);
      expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
      await until(() =>
        expect(document.activeElement).toBe(nameField("GitHub")),
      );
      m.stop();
    });
  });

  it("an error waits for the click it would move", async () => {
    const m = await mount();
    const name = nameField("Phone");
    name.focus();
    await fireEvent.input(name, { target: { value: "" } });
    await fireEvent.pointerDown(button("Remove GitHub"));
    button("Remove GitHub").focus();
    await tick();
    expect(alerts()).toEqual([]);
    await fireEvent.pointerUp(button("Remove GitHub"));
    await fireEvent.click(button("Remove GitHub"));
    await until(() => expect(alerts()).toEqual(["Give this detail a name."]));
    await until(() => expect(m.stored()).toHaveLength(3));
    m.stop();
  });

  describe("without write controls", () => {
    const snap = (over: Partial<TrackerSnapshot>) => {
      const base = settingsSnap();
      return settingsSnap({
        schema: {
          ...must(base.schema ?? undefined),
          details: [
            { name: "Phone", value: "+48" },
            { name: "Website", value: "" },
          ],
        },
        ...over,
      });
    };

    it("a read-only tracker shows plain text", () => {
      const { container } = renderSection(DetailsSection as never, {
        snapshot: snap({ readOnly: true }),
      });
      const items = within(container).getAllByRole("listitem");
      expect(items.map((i) => i.textContent?.replace(/\s+/g, " "))).toEqual([
        "Phone +48",
        "Website Not set",
      ]);
      expect(container.querySelectorAll("input, button")).toHaveLength(0);
    });

    it("a tracker that never loaded shows no list", () => {
      renderSection(DetailsSection as never, {
        snapshot: snap({ schema: null }),
      });
      expect(
        screen.getByText("Your details show here once the tracker has loaded."),
      ).toBeTruthy();
      expect(screen.queryByLabelText("Name")).toBeNull();
      expect(screen.queryAllByRole("button")).toHaveLength(0);
    });
  });
});
