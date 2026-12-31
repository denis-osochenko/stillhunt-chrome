import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import type { Draft } from "@/ui/job-form/types";
import { boardDraft } from "./board-draft";

const draft: Draft = {
  company: "Acme",
  title: "Engineer",
  link: "",
  linkEdited: false,
  status: "Phone screen",
  salary: "",
  notes: "",
  updatedAt: 1,
};
const store = (v: unknown) =>
  fakeBrowser.storage.local.set({ "sh:board-draft": v });

describe("the add dialog's draft", () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it("round-trips, with and without the category of a new status", async () => {
    expect(await boardDraft.read()).toBeNull();
    for (const d of [
      draft,
      { ...draft, newUnder: "Applied" },
      { ...draft, newUnder: "" },
    ]) {
      await boardDraft.write(d);
      expect(await boardDraft.read()).toEqual(d);
    }
    await boardDraft.drop();
    expect(await boardDraft.read()).toBeNull();
  });

  it("reads a malformed one as none", async () => {
    for (const bad of [
      "x",
      { ...draft, status: 1 },
      { ...draft, newUnder: 1 },
    ]) {
      await store(bad);
      expect(await boardDraft.read()).toBeNull();
    }
  });
});
