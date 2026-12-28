// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { WriteOutcome } from "@/service/contract/outcomes";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import {
  PREDEFINED_DETAILS,
  type Detail,
  type DetailChange,
} from "@/tracker/details";
import { must } from "@@/test/helpers/must";
import { until } from "@@/test/helpers/until";
import { createDetailsEditor } from "./editor.svelte";

const DETAILS: Detail[] = [
  { name: "Email", value: "ada@example.com" },
  { name: "GitHub", value: "https://github.com/ada" },
  { name: "Website", value: "" },
];

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "My tracker", id: "sheet1" },
    schema: null,
    rows: [],
    unknownLabels: [],
    readOnly: false,
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    details: DETAILS,
    ...over,
  };
}

const done = (result: unknown = null): WriteOutcome => ({
  status: "done",
  result,
});
const failed = (code: string, message: string): WriteOutcome =>
  ({ status: "failed", error: { code, message } }) as WriteOutcome;
const queued: WriteOutcome = {
  status: "queued",
  id: "w1",
  error: { code: "Offline", message: "fetch failed" },
};

function setup(first: TrackerSnapshot = snap()) {
  let current = first;
  const rpc = vi.fn<(method: string, params: unknown) => Promise<WriteOutcome>>(
    async () => done(),
  );
  const editor = createDetailsEditor({
    rpc: rpc as never,
    snapshot: () => current,
  });
  editor.sync();
  return {
    editor,
    rpc,
    /** A new copy of the tracker arrives. */
    push(next: TrackerSnapshot) {
      current = next;
      editor.sync();
    },
    changes: (): DetailChange[] =>
      rpc.mock.calls.map((c) => (c[1] as { change: DetailChange }).change),
    row: (name: string) =>
      must(editor.rows.find((r) => (r.saved ?? r.name) === name)),
    shown: () => editor.rows.map((r) => [r.name, r.value]),
  };
}

describe("the list", () => {
  it("has one row per detail, in sheet order", () => {
    const { shown, editor } = setup();
    expect(shown()).toEqual(DETAILS.map((d) => [d.name, d.value]));
    expect(editor.message).toBe("");
    expect(editor.undoable).toBeNull();
  });
  it("shows the predefined names for a copy of the tracker without details", () => {
    const { shown, rpc } = setup(snap({ details: undefined }));
    expect(shown()).toEqual(PREDEFINED_DETAILS.map((n) => [n, ""]));
    expect(rpc).not.toHaveBeenCalled();
  });
  it("stays empty for a tab with only its header", () => {
    expect(setup(snap({ details: [] })).shown()).toEqual([]);
  });
  it("keeps each row's key across a new copy of the tracker", () => {
    const { editor, push } = setup();
    const keys = editor.rows.map((r) => r.key);
    push(snap({ details: [...DETAILS].reverse() }));
    expect(editor.rows.map((r) => r.key)).toEqual([...keys].reverse());
  });
  it("follows the sheet: a changed value, a new row, a removed one", () => {
    const { push, shown } = setup();
    push(
      snap({
        details: [
          { name: "Email", value: "new@example.com" },
          { name: "Phone", value: "1" },
        ],
      }),
    );
    expect(shown()).toEqual([
      ["Email", "new@example.com"],
      ["Phone", "1"],
    ]);
  });
  it("keeps what is being typed when a new copy arrives", () => {
    const { editor, push, row } = setup();
    editor.type(row("GitHub").key, "value", "typing");
    editor.type(row("Email").key, "name", "E-mail");
    push(snap({ details: DETAILS.map((d) => ({ ...d, value: "sheet" })) }));
    expect(row("GitHub").value).toBe("typing");
    expect(row("Email").name).toBe("E-mail");
    expect(row("Email").value).toBe("sheet");
    expect(row("Website").value).toBe("sheet");
  });
  it("ignores typing in a row that is gone", () => {
    const { editor, shown } = setup();
    editor.type(999, "name", "x");
    expect(shown()).toEqual(DETAILS.map((d) => [d.name, d.value]));
  });
});

describe("saving a field", () => {
  it("writes a changed value to the row with that name and says it is saved", async () => {
    const { editor, row, changes } = setup();
    editor.type(row("GitHub").key, "value", " https://github.com/lovelace ");
    await editor.commit(row("GitHub").key);
    expect(changes()).toEqual([
      { kind: "value", name: "GitHub", value: "https://github.com/lovelace" },
    ]);
    expect(row("GitHub").value).toBe("https://github.com/lovelace");
    expect(editor.message).toBe("GitHub saved.");
  });
  it("writes nothing when the text did not change", async () => {
    const { editor, row, rpc } = setup();
    await editor.commit(row("GitHub").key);
    editor.type(row("GitHub").key, "value", "  https://github.com/ada ");
    await editor.commit(row("GitHub").key, { leaving: true });
    expect(rpc).not.toHaveBeenCalled();
    expect(row("GitHub").value).toBe("https://github.com/ada");
    expect(editor.message).toBe("");
  });
  it("does not rewrite text typed in the sheet that Settings would store differently", async () => {
    const { editor, row, rpc } = setup(
      snap({
        details: [
          { name: "Two\nlines", value: "first\nsecond" },
          { name: "Email", value: "" },
        ],
      }),
    );
    await editor.commit(row("Two\nlines").key, { leaving: true });
    expect(rpc).not.toHaveBeenCalled();
    expect(row("Two\nlines").value).toBe("first\nsecond");
  });
  it("writes a changed value once, not again on the next blur", async () => {
    const { editor, row, rpc } = setup();
    editor.type(row("Website").key, "value", "https://ada.dev");
    await editor.commit(row("Website").key);
    await editor.commit(row("Website").key, { leaving: true });
    expect(rpc).toHaveBeenCalledTimes(1);
  });
  it("can empty a value", async () => {
    const { editor, row, changes } = setup();
    editor.type(row("Email").key, "value", "  ");
    await editor.commit(row("Email").key);
    expect(changes()).toEqual([{ kind: "value", name: "Email", value: "" }]);
    expect(row("Email").value).toBe("");
  });
  it("renames the row and addresses it by its new name afterwards", async () => {
    const { editor, row, changes } = setup();
    const key = row("GitHub").key;
    editor.type(key, "name", "Git ");
    await editor.commit(key);
    expect(editor.message).toBe("Git saved.");
    expect(row("Git").saved).toBe("Git");
    expect(row("Git").name).toBe("Git");
    editor.type(key, "value", "v");
    await editor.commit(key);
    expect(changes()).toEqual([
      { kind: "rename", name: "GitHub", to: "Git" },
      { kind: "value", name: "Git", value: "v" },
    ]);
  });
  it("writes a changed name and a changed value of one row, name first", async () => {
    const { editor, row, changes } = setup();
    const key = row("GitHub").key;
    editor.type(key, "name", "Code");
    editor.type(key, "value", "c");
    await editor.commit(key);
    expect(changes()).toEqual([
      { kind: "rename", name: "GitHub", to: "Code" },
      { kind: "value", name: "Code", value: "c" },
    ]);
    expect(editor.message).toBe("Code saved.");
  });
  it("allows a change of case in a name", async () => {
    const { editor, row, changes } = setup();
    const key = row("GitHub").key;
    editor.type(key, "name", "Github");
    await editor.commit(key);
    expect(changes()).toEqual([
      { kind: "rename", name: "GitHub", to: "Github" },
    ]);
    expect(row("Github").error).toBe("");
  });
  it("runs one write at a time, in the order asked", async () => {
    const { editor, row, rpc } = setup();
    const order: string[] = [];
    let release: () => void = () => {};
    rpc.mockImplementationOnce(async () => {
      order.push("first starts");
      await new Promise<void>((resolve) => {
        release = resolve;
      });
      order.push("first ends");
      return done();
    });
    rpc.mockImplementationOnce(async () => {
      order.push("second starts");
      return done();
    });
    editor.type(row("Email").key, "value", "a");
    const first = editor.commit(row("Email").key);
    editor.type(row("Website").key, "value", "b");
    const second = editor.commit(row("Website").key);
    await until(() => expect(order).toEqual(["first starts"]));
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["first starts", "first ends", "second starts"]);
  });
  it("keeps text typed while its write ran, and saves it on the next blur", async () => {
    const { editor, row, rpc, changes } = setup();
    const key = row("Email").key;
    rpc.mockImplementationOnce(async () => {
      editor.type(key, "value", "second");
      return done();
    });
    editor.type(key, "value", "first");
    await editor.commit(key);
    expect(row("Email").value).toBe("second");
    await editor.commit(key);
    expect(changes().map((c) => (c as { value: string }).value)).toEqual([
      "first",
      "second",
    ]);
  });
  it("does nothing for a row that is gone", async () => {
    const { editor, rpc } = setup();
    await editor.commit(999);
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("names that are refused", () => {
  it("an empty name: the message under the row, nothing written, the text kept", async () => {
    const { editor, row, rpc } = setup();
    const key = row("GitHub").key;
    editor.type(key, "name", "  ");
    await editor.commit(key);
    const r = must(editor.rows.find((x) => x.key === key));
    expect(r.error).toBe("Give this detail a name.");
    expect(r.name).toBe("  ");
    expect(r.saved).toBe("GitHub");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("a name already in the list, ignoring case and extra spaces", async () => {
    const { editor, row, rpc } = setup();
    const key = row("GitHub").key;
    editor.type(key, "name", "  EMAIL ");
    await editor.commit(key);
    const r = must(editor.rows.find((x) => x.key === key));
    expect(r.error).toBe("“EMAIL” is already in the list.");
    expect(r.name).toBe("  EMAIL ");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("writes no value of the row while its name is refused", async () => {
    const { editor, row, rpc } = setup();
    const key = row("GitHub").key;
    editor.type(key, "name", "Email");
    editor.type(key, "value", "v");
    await editor.commit(key);
    expect(rpc).not.toHaveBeenCalled();
    expect(must(editor.rows.find((x) => x.key === key)).value).toBe("v");
  });
  it("clears the message once the name is fixed", async () => {
    const { editor, row, changes } = setup();
    const key = row("GitHub").key;
    editor.type(key, "name", "");
    await editor.commit(key);
    editor.type(key, "name", "Code");
    await editor.commit(key);
    expect(row("Code").error).toBe("");
    expect(changes()).toEqual([{ kind: "rename", name: "GitHub", to: "Code" }]);
  });
  it("clears the message when the old name is typed back", async () => {
    const { editor, row, rpc } = setup();
    const key = row("GitHub").key;
    editor.type(key, "name", "");
    await editor.commit(key);
    editor.type(key, "name", "GitHub");
    await editor.commit(key);
    expect(row("GitHub").error).toBe("");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("shows the sheet's own refusal under the row", async () => {
    const { editor, row, rpc } = setup();
    rpc.mockResolvedValueOnce(
      failed("Duplicate", "“Code” is already in the list."),
    );
    const key = row("GitHub").key;
    editor.type(key, "name", "Code");
    await editor.commit(key);
    const r = must(editor.rows.find((x) => x.key === key));
    expect(r.error).toBe("“Code” is already in the list.");
    expect(r.name).toBe("Code");
    expect(r.saved).toBe("GitHub");
    expect(editor.message).toBe("");
  });
});

describe("adding a detail", () => {
  it("appends an empty row and writes nothing", () => {
    const { editor, rpc, shown } = setup();
    const key = editor.add();
    expect(shown().at(-1)).toEqual(["", ""]);
    expect(must(editor.rows.at(-1)).key).toBe(key);
    expect(must(editor.rows.at(-1)).saved).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("writes the row once it has a name", async () => {
    const { editor, changes, row } = setup();
    const key = editor.add();
    editor.type(key, "name", " Portfolio ");
    await editor.commit(key);
    expect(changes()).toEqual([{ kind: "add", name: "Portfolio", value: "" }]);
    expect(editor.message).toBe("Portfolio saved.");
    expect(row("Portfolio").saved).toBe("Portfolio");
    editor.type(key, "value", "https://ada.dev");
    await editor.commit(key, { leaving: true });
    expect(changes()[1]).toEqual({
      kind: "value",
      name: "Portfolio",
      value: "https://ada.dev",
    });
  });
  it("writes name and value together when the value was typed first", async () => {
    const { editor, changes } = setup();
    const key = editor.add();
    editor.type(key, "value", "v");
    await editor.commit(key);
    expect(changes()).toEqual([]);
    editor.type(key, "name", "Portfolio");
    await editor.commit(key);
    expect(changes()).toEqual([{ kind: "add", name: "Portfolio", value: "v" }]);
  });
  it("waits, without a message, while focus is still in the nameless row", async () => {
    const { editor, rpc } = setup();
    const key = editor.add();
    await editor.commit(key);
    expect(must(editor.rows.at(-1)).error).toBe("");
    expect(editor.rows).toHaveLength(DETAILS.length + 1);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("drops a new row left without a name and a value", async () => {
    const { editor, rpc } = setup();
    const key = editor.add();
    await editor.commit(key, { leaving: true });
    expect(editor.rows).toHaveLength(DETAILS.length);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("asks for a name when a new row is left with only a value", async () => {
    const { editor, rpc } = setup();
    const key = editor.add();
    editor.type(key, "value", "v");
    await editor.commit(key, { leaving: true });
    const r = must(editor.rows.at(-1));
    expect(r.error).toBe("Give this detail a name.");
    expect(r.value).toBe("v");
    expect(rpc).not.toHaveBeenCalled();
  });
  it("asks for a name when Enter is pressed in a nameless new row", async () => {
    const { editor } = setup();
    const key = editor.add();
    await editor.commit(key, { asked: true });
    expect(must(editor.rows.at(-1)).error).toBe("Give this detail a name.");
  });
  it("refuses a name already in the list and keeps the text", async () => {
    const { editor, rpc } = setup();
    const key = editor.add();
    editor.type(key, "name", "github");
    await editor.commit(key);
    const r = must(editor.rows.at(-1));
    expect(r.error).toBe("“github” is already in the list.");
    expect(r.name).toBe("github");
    expect(r.saved).toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });
  it("keeps an unsaved new row at the end when a new copy arrives", () => {
    const { editor, push, shown } = setup();
    const key = editor.add();
    editor.type(key, "name", "Port");
    push(snap());
    expect(shown().at(-1)).toEqual(["Port", ""]);
    expect(editor.rows).toHaveLength(DETAILS.length + 1);
  });
  it("is one row, not two, once the sheet shows the new detail", async () => {
    const { editor, push, shown } = setup();
    const key = editor.add();
    editor.type(key, "name", "Portfolio");
    await editor.commit(key);
    push(snap({ details: [...DETAILS, { name: "Portfolio", value: "" }] }));
    expect(shown().filter(([n]) => n === "Portfolio")).toHaveLength(1);
    expect(must(editor.rows.at(-1)).key).toBe(key);
  });
});

describe("removing and undoing", () => {
  const removed = { row: 2, cells: ["GitHub", "https://github.com/ada", "x"] };

  it("takes the row out at once and offers Undo", async () => {
    const { editor, row, rpc, changes, shown } = setup();
    rpc.mockResolvedValueOnce(done(removed));
    expect(await editor.remove(row("GitHub").key)).toBe(true);
    expect(changes()).toEqual([{ kind: "remove", name: "GitHub" }]);
    expect(shown().map(([n]) => n)).toEqual(["Email", "Website"]);
    expect(editor.message).toBe("GitHub removed.");
    expect(editor.undoable).toBe("GitHub");
  });
  it("Undo puts the row back in its place with its value", async () => {
    const { editor, row, rpc, changes, shown } = setup();
    rpc.mockResolvedValueOnce(done(removed));
    await editor.remove(row("GitHub").key);
    const key = await editor.undo();
    expect(changes()[1]).toEqual({ kind: "restore", ...removed });
    expect(shown()).toEqual(DETAILS.map((d) => [d.name, d.value]));
    expect(must(editor.rows[1]).key).toBe(key);
    expect(editor.message).toBe("GitHub restored.");
    expect(editor.undoable).toBeNull();
  });
  it("offers Undo only until the next change in the section", async () => {
    const { editor, row, rpc } = setup();
    rpc.mockResolvedValueOnce(done(removed));
    await editor.remove(row("GitHub").key);
    await editor.commit(row("Email").key);
    expect(editor.undoable).toBe("GitHub");
    editor.type(row("Email").key, "value", "x");
    await editor.commit(row("Email").key);
    expect(editor.undoable).toBeNull();
    expect(await editor.undo()).toBeNull();
    expect(rpc).toHaveBeenCalledTimes(2);
  });
  it("removes a new row that was never written without a write", async () => {
    const { editor, rpc } = setup();
    const key = editor.add();
    expect(await editor.remove(key)).toBe(false);
    expect(editor.rows).toHaveLength(DETAILS.length);
    expect(rpc).not.toHaveBeenCalled();
    expect(editor.message).toBe("");
  });
  it("offers no Undo when the write gave no row back", async () => {
    const { editor, row } = setup();
    expect(await editor.remove(row("GitHub").key)).toBe(false);
    expect(editor.message).toBe("GitHub removed.");
    expect(editor.undoable).toBeNull();
  });
  it("does nothing for a row that is gone", async () => {
    const { editor, rpc } = setup();
    expect(await editor.remove(999)).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });
  it("says why Undo did not go through and keeps the list", async () => {
    const { editor, row, rpc, shown } = setup();
    rpc.mockResolvedValueOnce(done(removed));
    await editor.remove(row("GitHub").key);
    rpc.mockResolvedValueOnce(
      failed("Duplicate", "“GitHub” is already in the list."),
    );
    expect(await editor.undo()).toBeNull();
    expect(editor.message).toBe(
      "Could not save: “GitHub” is already in the list.",
    );
    expect(shown().map(([n]) => n)).toEqual(["Email", "Website"]);
  });
  it("keeps Undo on offer after an Undo that did not go through, so it can be tried again", async () => {
    const { editor, row, rpc, changes, shown } = setup();
    rpc.mockResolvedValueOnce(done(removed));
    await editor.remove(row("GitHub").key);
    rpc.mockResolvedValueOnce(failed("Unknown", "HTTP 400"));
    expect(await editor.undo()).toBeNull();
    expect(editor.undoable).toBe("GitHub");
    rpc.mockRejectedValueOnce(new Error("worker asleep"));
    expect(await editor.undo()).toBeNull();
    expect(editor.undoable).toBe("GitHub");
    expect(await editor.undo()).not.toBeNull();
    expect(changes().slice(1)).toEqual(
      Array(3).fill({ kind: "restore", ...removed }),
    );
    expect(shown().map(([n]) => n)).toEqual(["Email", "GitHub", "Website"]);
    expect(editor.undoable).toBeNull();
  });
});

describe("a change that waited in the queue and was refused later", () => {
  const failure = (id: string, code: string, message: string) =>
    ({
      id,
      type: "changeDetail",
      key: "GitHub",
      company: "",
      error: { code, message },
      at: 1,
    }) as NonNullable<TrackerSnapshot["failed"]>[number];
  const acks = (rpc: { mock: { calls: unknown[][] } }) =>
    rpc.mock.calls.filter((c) => c[0] === "tracker.ackFailed").map((c) => c[1]);

  async function queuedChange() {
    const t = setup();
    t.rpc.mockResolvedValueOnce(queued);
    t.editor.type(t.row("GitHub").key, "value", "typed");
    await t.editor.commit(t.row("GitHub").key);
    expect(t.editor.message).toMatch(/saved when the tracker is reachable/);
    t.push(snap({ pendingWrites: 1 }));
    return t;
  }

  it("says that the detail is no longer in the sheet, once, and shows the current list", async () => {
    const { editor, rpc, push, shown } = await queuedChange();
    const gone = snap({
      details: DETAILS.filter((d) => d.name !== "GitHub"),
      failed: [
        failure("w1", "RowNotFound", "“GitHub” is no longer in your sheet."),
      ],
    });
    push(gone);
    expect(editor.message).toBe("“GitHub” is no longer in your sheet.");
    expect(shown().map(([n]) => n)).toEqual(["Email", "Website"]);
    expect(acks(rpc)).toEqual([{ ids: ["w1"] }]);
    // The same copy again, before the acknowledgement is published, says nothing new.
    await editor.commit(must(editor.rows[0]).key);
    push(gone);
    expect(acks(rpc)).toHaveLength(1);
  });
  it("says that Google refused it and puts the sheet's text back", async () => {
    const { editor, row, push } = await queuedChange();
    push(snap({ failed: [failure("w1", "Forbidden", "403")] }));
    expect(editor.message).toMatch(/^Could not save: Google refused access/);
    expect(row("GitHub").value).toBe("https://github.com/ada");
  });
  it("says it while other changes still wait, and survives a failed acknowledgement", async () => {
    const { editor, rpc, push } = await queuedChange();
    rpc.mockRejectedValueOnce(new Error("worker asleep"));
    push(
      snap({
        pendingWrites: 1,
        failed: [
          failure("w2", "Forbidden", "403"),
          failure("w1", "RowNotFound", "older"),
        ],
      }),
    );
    // The newest is the one said; both are acknowledged.
    expect(editor.message).toMatch(/^Could not save: Google refused access/);
    expect(acks(rpc)).toEqual([{ ids: ["w2", "w1"] }]);
    await Promise.resolve();
  });
  it("leaves the board's failed writes alone", async () => {
    const { editor, rpc, push } = await queuedChange();
    push(
      snap({
        failed: [{ ...failure("f1", "Forbidden", "403"), type: "setStatus" }],
      }),
    );
    expect(editor.message).toMatch(/saved when the tracker is reachable/);
    expect(acks(rpc)).toEqual([]);
  });
});

describe("writes that do not go through", () => {
  it("a detail that is gone from the sheet: says so and shows the current list", async () => {
    const { editor, row, rpc, push, shown } = setup();
    rpc.mockResolvedValueOnce(
      failed("RowNotFound", "“GitHub” is no longer in your sheet."),
    );
    editor.type(row("GitHub").key, "value", "typed");
    await editor.commit(row("GitHub").key);
    expect(editor.message).toBe("“GitHub” is no longer in your sheet.");
    // In that row the typed text gives way to the sheet's.
    expect(row("GitHub").value).toBe("https://github.com/ada");
    push(snap({ details: DETAILS.filter((d) => d.name !== "GitHub") }));
    expect(shown().map(([n]) => n)).toEqual(["Email", "Website"]);
    expect(editor.message).toBe("“GitHub” is no longer in your sheet.");
  });
  it("a detail that is gone takes nothing typed elsewhere with it: other rows and new rows keep their text", async () => {
    const { editor, row, rpc, push, shown, changes } = setup();
    rpc.mockResolvedValueOnce(
      failed("RowNotFound", "“GitHub” is no longer in your sheet."),
    );
    editor.type(row("GitHub").key, "value", "typed");
    const saving = editor.commit(row("GitHub").key);
    // The write is on its way; the user moves on and keeps typing.
    const fresh = editor.add();
    editor.type(fresh, "value", "long text");
    editor.type(row("Email").key, "value", "typing elsewhere");
    await saving;
    expect(editor.message).toBe("“GitHub” is no longer in your sheet.");
    expect(shown()).toEqual([
      ["Email", "typing elsewhere"],
      ["GitHub", "https://github.com/ada"],
      ["Website", ""],
      ["", "long text"],
    ]);
    push(snap({ details: DETAILS.filter((d) => d.name !== "GitHub") }));
    expect(shown()).toEqual([
      ["Email", "typing elsewhere"],
      ["Website", ""],
      ["", "long text"],
    ]);
    // What was kept can still be saved.
    await editor.commit(row("Email").key);
    expect(changes().at(-1)).toEqual({
      kind: "value",
      name: "Email",
      value: "typing elsewhere",
    });
  });
  it("a detail that goes from the sheet while the user types in it is said, not dropped in silence", async () => {
    const { editor, row, rpc, push, shown } = setup();
    const key = row("GitHub").key;
    editor.type(key, "value", "typed");
    // A fresh copy of the tracker arrives before the field is left.
    push(snap({ details: DETAILS.filter((d) => d.name !== "GitHub") }));
    expect(editor.message).toBe("“GitHub” is no longer in your sheet.");
    expect(shown().map(([n]) => n)).toEqual(["Email", "Website"]);
    await editor.commit(key, { leaving: true });
    expect(rpc).not.toHaveBeenCalled();
    expect(editor.message).toBe("“GitHub” is no longer in your sheet.");
  });
  it("says the same when the detail was renamed in the sheet under a typed name", async () => {
    const { editor, row, push, shown } = setup();
    editor.type(row("GitHub").key, "name", "Code");
    push(
      snap({
        details: DETAILS.map((d) =>
          d.name === "GitHub" ? { ...d, name: "Git" } : d,
        ),
      }),
    );
    expect(editor.message).toBe("“GitHub” is no longer in your sheet.");
    expect(shown().map(([n]) => n)).toEqual(["Email", "Git", "Website"]);
  });
  it("follows the sheet without a word when an untouched detail goes", () => {
    const { editor, push } = setup();
    push(snap({ details: DETAILS.filter((d) => d.name !== "GitHub") }));
    expect(editor.message).toBe("");
  });
  it("a removal of a detail that is gone says so too", async () => {
    const { editor, row, rpc } = setup();
    rpc.mockResolvedValueOnce(
      failed("RowNotFound", "“GitHub” is no longer in your sheet."),
    );
    expect(await editor.remove(row("GitHub").key)).toBe(false);
    expect(editor.message).toBe("“GitHub” is no longer in your sheet.");
    expect(editor.undoable).toBeNull();
  });
  it("a write Google refuses shows the reason and leaves the row as typed", async () => {
    const { editor, row, rpc } = setup();
    rpc.mockResolvedValueOnce(failed("Forbidden", "403"));
    editor.type(row("GitHub").key, "value", "typed");
    await editor.commit(row("GitHub").key);
    expect(editor.message).toMatch(/^Could not save: Google refused access/);
    expect(row("GitHub").value).toBe("typed");
    expect(row("GitHub").error).toBe("");
  });
  it("tries a refused write again on the next blur", async () => {
    const { editor, row, rpc } = setup();
    rpc.mockResolvedValueOnce(failed("Forbidden", "403"));
    editor.type(row("GitHub").key, "value", "typed");
    await editor.commit(row("GitHub").key);
    await editor.commit(row("GitHub").key);
    expect(rpc).toHaveBeenCalledTimes(2);
    expect(editor.message).toBe("GitHub saved.");
  });
  it("a call that throws is reported like a refused write", async () => {
    const { editor, row, rpc } = setup();
    rpc.mockRejectedValueOnce(new Error("worker asleep"));
    editor.type(row("GitHub").key, "value", "typed");
    await editor.commit(row("GitHub").key);
    expect(editor.message).toMatch(/^Could not save: /);
  });
  it("a write that cannot reach Google says it will be saved later", async () => {
    const { editor, row, rpc } = setup();
    rpc.mockResolvedValueOnce(queued);
    editor.type(row("GitHub").key, "value", "typed");
    await editor.commit(row("GitHub").key);
    expect(editor.message).toMatch(
      /^Not saved yet .* It will be saved when the tracker is reachable again\.$/,
    );
    expect(row("GitHub").value).toBe("typed");
  });
  it("keeps a queued change on screen until the queue is written", async () => {
    const { editor, row, rpc, push } = setup();
    rpc.mockResolvedValueOnce(queued);
    const key = row("GitHub").key;
    editor.type(key, "name", "Code");
    await editor.commit(key);
    // The stored copy still shows the sheet as it was.
    push(snap({ pendingWrites: 1 }));
    expect(row("Code").key).toBe(key);
    push(
      snap({
        details: DETAILS.map((d) =>
          d.name === "GitHub" ? { ...d, name: "Code" } : d,
        ),
      }),
    );
    expect(row("Code").key).toBe(key);
    expect(editor.rows).toHaveLength(DETAILS.length);
  });
  it("a queued new row, removal and Undo stay as asked, with the message", async () => {
    const { editor, row, rpc, shown } = setup();
    rpc.mockResolvedValue(queued);
    const key = editor.add();
    editor.type(key, "name", "Portfolio");
    await editor.commit(key);
    expect(row("Portfolio").saved).toBe("Portfolio");
    expect(editor.message).toMatch(/^Not saved yet/);
    expect(await editor.remove(row("Email").key)).toBe(false);
    expect(shown().map(([n]) => n)).not.toContain("Email");
    expect(editor.message).toMatch(/^Not saved yet/);
    expect(editor.undoable).toBeNull();
  });
  it("a queued Undo puts the row back on screen", async () => {
    const { editor, row, rpc, shown } = setup();
    rpc.mockResolvedValueOnce(done({ row: 2, cells: ["GitHub", "g"] }));
    await editor.remove(row("GitHub").key);
    rpc.mockResolvedValueOnce(queued);
    expect(await editor.undo()).not.toBeNull();
    expect(shown().map(([n]) => n)).toEqual(["Email", "GitHub", "Website"]);
    expect(editor.message).toMatch(/^Not saved yet/);
  });
  it("takes a copy that arrived during a write once the write is over", async () => {
    const { editor, row, rpc, push, shown } = setup();
    rpc.mockImplementationOnce(async () => {
      push(
        snap({
          details: [
            { name: "Email", value: "typed" },
            { name: "Fax", value: "1" },
          ],
        }),
      );
      // Still the list as it was: the write is not over.
      expect(shown()).toHaveLength(DETAILS.length);
      return done();
    });
    editor.type(row("Email").key, "value", "typed");
    await editor.commit(row("Email").key);
    expect(shown()).toEqual([
      ["Email", "typed"],
      ["Fax", "1"],
    ]);
  });
});
