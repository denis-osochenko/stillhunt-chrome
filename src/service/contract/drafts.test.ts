import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  clearDrafts,
  dropDraft,
  readDraft,
  writeDraft,
  type Draft,
} from "./drafts";

const draft = (n: number): Draft => ({
  company: `Co ${n}`,
  title: `Role ${n}`,
  link: "https://www.linkedin.com/jobs/view/1",
  linkEdited: false,
  status: "Saved",
  salary: "",
  notes: "",
  updatedAt: n,
});

describe("drafts store", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("reads null before anything is stored, then round-trips a draft under sh:drafts", async () => {
    expect(await readDraft(7)).toBeNull();
    await writeDraft(7, draft(1));
    expect(await readDraft(7)).toEqual(draft(1));
    expect(
      (await fakeBrowser.storage.local.get("sh:drafts"))["sh:drafts"],
    ).toEqual({ "7": draft(1) });
  });

  it("keeps two tabs independent", async () => {
    await writeDraft(1, draft(1));
    await writeDraft(2, draft(2));
    expect(await readDraft(1)).toEqual(draft(1));
    expect(await readDraft(2)).toEqual(draft(2));
  });

  it("dropDraft removes one tab and keeps the other", async () => {
    await writeDraft(1, draft(1));
    await writeDraft(2, draft(2));
    await dropDraft(1);
    expect(await readDraft(1)).toBeNull();
    expect(await readDraft(2)).toEqual(draft(2));
  });

  it("clearDrafts empties every tab", async () => {
    await writeDraft(1, draft(1));
    await writeDraft(2, draft(2));
    await clearDrafts();
    expect(await readDraft(1)).toBeNull();
    expect(await readDraft(2)).toBeNull();
  });

  it("keeps the category of a new status, also none; any other type is malformed", async () => {
    for (const newUnder of ["Applied", ""]) {
      await writeDraft(1, { ...draft(1), newUnder });
      expect(await readDraft(1)).toEqual({ ...draft(1), newUnder });
    }
    await fakeBrowser.storage.local.set({
      "sh:drafts": { "1": { ...draft(1), newUnder: 1 } },
    });
    expect(await readDraft(1)).toBeNull();
  });

  it("malformed stored values read as none", async () => {
    await fakeBrowser.storage.local.set({ "sh:drafts": "x" });
    expect(await readDraft(1)).toBeNull();
    await fakeBrowser.storage.local.set({
      "sh:drafts": { "1": { title: "Role", updatedAt: 1 } },
    });
    expect(await readDraft(1)).toBeNull();
  });

  it("a malformed entry does not hide a valid one, and a write drops it", async () => {
    await fakeBrowser.storage.local.set({
      "sh:drafts": { "1": { title: "Role", updatedAt: 1 }, "2": draft(2) },
    });
    expect(await readDraft(1)).toBeNull();
    expect(await readDraft(2)).toEqual(draft(2));
    await writeDraft(3, draft(3));
    const stored = (await fakeBrowser.storage.local.get("sh:drafts"))[
      "sh:drafts"
    ] as Record<string, Draft>;
    expect(stored).toEqual({ "2": draft(2), "3": draft(3) });
    expect(stored["1"]).toBeUndefined();
  });
});
