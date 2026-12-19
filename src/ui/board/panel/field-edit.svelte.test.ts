import { describe, expect, it, vi } from "vitest";
import type { EditResult } from "../state/edits";
import {
  createFieldEdit,
  type CheckResult,
  type SaveFn,
} from "./field-edit.svelte";

function make(
  over: {
    value?: string;
    limit?: number;
    save?: SaveFn;
    check?: (text: string) => CheckResult;
    useMine?: (t: string) => Promise<EditResult>;
  } = {},
) {
  const save = vi.fn<SaveFn>(over.save ?? (async () => ({ ok: true })));
  const useMine = vi.fn(over.useMine ?? (async () => ({ ok: true }) as const));
  const edit = createFieldEdit({
    value: () => over.value ?? "100k",
    limit: over.limit ?? 200,
    check: () => over.check,
    save: () => save,
    useMine: () => useMine,
  });
  return { edit, save, useMine };
}

describe("createFieldEdit", () => {
  it("Use my text keeps the chosen text and a later commit sends nothing", async () => {
    const { edit, save, useMine } = make({
      save: async () => ({ conflict: "90k" }),
    });
    edit.draft = "120k";
    await edit.commit();
    expect(edit.draft).toBe("90k");
    expect(edit.mine).toBe("120k");
    await edit.keepMine();
    expect(useMine).toHaveBeenCalledWith("120k");
    expect(edit.draft).toBe("120k");
    expect(edit.mine).toBeNull();
    await edit.commit();
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("an unchanged commit sends nothing", async () => {
    const { edit, save } = make();
    await edit.commit();
    expect(save).not.toHaveBeenCalled();
  });

  it("over the limit sets an error and sends nothing", async () => {
    const { edit, save } = make({ limit: 200 });
    edit.draft = "x".repeat(201);
    await edit.commit();
    expect(edit.error).toBe("Too long: 200 characters at most.");
    expect(save).not.toHaveBeenCalled();
  });

  it("text typed during a save is sent when it answers, with the returned key", async () => {
    let release!: (r: EditResult) => void;
    const first = new Promise<EditResult>((r) => (release = r));
    const { edit, save } = make({
      save: () =>
        save.mock.calls.length === 1 ? first : Promise.resolve({ ok: true }),
    });
    edit.draft = "120k";
    const p = edit.commit();
    edit.draft = "130k";
    await edit.commit();
    release({ ok: true, key: "k2" });
    await p;
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]).toEqual(["130k", "120k", "k2"]);
  });

  it("a conflict keeps text typed during the flight as mine", async () => {
    let release!: (r: EditResult) => void;
    const first = new Promise<EditResult>((r) => (release = r));
    const { edit } = make({ save: () => first });
    edit.draft = "120k";
    const p = edit.commit();
    edit.draft = "120k+bonus";
    release({ conflict: "90k" });
    await p;
    expect(edit.mine).toBe("120k+bonus");
    expect(edit.draft).toBe("90k");
  });

  it("sync updates an untouched draft only", () => {
    const { edit } = make();
    edit.sync("110k");
    expect(edit.draft).toBe("110k");
    edit.draft = "typed";
    edit.sync("120k");
    expect(edit.draft).toBe("typed");
  });

  it("a revert typed during an ordinary save stays after it settles", async () => {
    let release!: (r: EditResult) => void;
    const first = new Promise<EditResult>((r) => (release = r));
    const { edit } = make({ save: () => first });
    edit.draft = "120k";
    const p = edit.commit();
    edit.draft = "100k";
    release({ ok: true });
    await p;
    expect(edit.draft).toBe("100k");
  });

  it("a commit during a save is queued, not sent twice at once", async () => {
    let release!: (r: EditResult) => void;
    const first = new Promise<EditResult>((r) => (release = r));
    const { edit, save } = make({ save: () => first });
    edit.draft = "120k";
    const p = edit.commit();
    await edit.commit();
    expect(save).toHaveBeenCalledTimes(1);
    release({ ok: true });
    await p;
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("a draft equal to the board's latest value is adopted without a save", async () => {
    const { edit, save } = make();
    edit.sync("110k");
    edit.draft = "120k";
    edit.sync("120k");
    edit.draft = "120k";
    await edit.commit();
    expect(save).not.toHaveBeenCalled();
  });

  it("a duplicate check result shows the panel's hint and sends nothing", async () => {
    const { edit, save } = make({ check: () => ({ duplicate: true }) });
    edit.draft = "120k";
    await edit.commit();
    expect(edit.duplicate).toBe(true);
    expect(edit.error).toBe("Another job already has this company and title.");
    expect(save).not.toHaveBeenCalled();
  });

  it("an error check result is shown as is and clears the duplicate flag", async () => {
    let dup = true;
    const { edit, save } = make({
      check: () => (dup ? { duplicate: true } : { error: "No." }),
    });
    edit.draft = "120k";
    await edit.commit();
    dup = false;
    await edit.commit();
    expect(edit.duplicate).toBe(false);
    expect(edit.error).toBe("No.");
    expect(save).not.toHaveBeenCalled();
  });

  it("a save that throws settles like a failed one and the queued commit still runs", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { edit, save } = make({
      save: async () => {
        if (save.mock.calls.length === 1) {
          await gate;
          throw new Error("boom");
        }
        return { ok: true };
      },
    });
    edit.draft = "120k";
    const p = edit.commit();
    edit.draft = "130k";
    await edit.commit();
    release();
    await p;
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]?.[0]).toBe("130k");
    expect(edit.error).toBeNull();
  });

  it("a save that throws shows an error", async () => {
    const { edit } = make({
      save: async () => {
        throw new Error("boom");
      },
    });
    edit.draft = "120k";
    await edit.commit();
    expect(edit.error).not.toBeNull();
  });
});
