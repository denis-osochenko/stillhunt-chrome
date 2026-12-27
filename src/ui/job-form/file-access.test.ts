import { describe, expect, it, vi } from "vitest";
import { snap } from "@@/test/helpers/board";
import { EXCEL } from "@@/test/helpers/services";
import type { TrackerSnapshot } from "@/service/contract/snapshot";
import { accessGate, askAccess } from "./file-access";

const file = (over: Partial<TrackerSnapshot> = {}) =>
  snap([], { ...EXCEL, ...over });
const withdrawn = () => file({ error: { code: "FileAccess", message: "x" } });

function gate(s: TrackerSnapshot, answer: () => Promise<boolean>) {
  const files = { request: vi.fn(answer) };
  const reread = vi.fn(async () => {});
  return { files, reread, ask: accessGate(files, () => s, reread) };
}

describe("file access", () => {
  it("asks nothing for a Google sheet or without a tracker", () => {
    const files = { request: vi.fn(async () => true) };
    expect(askAccess(files, snap([]))).toBeNull();
    expect(askAccess(files, null)).toBeNull();
    expect(files.request).not.toHaveBeenCalled();
  });

  it("asks before anything is awaited: Chrome needs the click", () => {
    const g = gate(file(), async () => true);
    void g.ask();
    expect(g.files.request).toHaveBeenCalledWith("f1");
  });

  it("given: goes on, and reads again only a copy read without access", async () => {
    const works = gate(file(), async () => true);
    await expect(works.ask()).resolves.toBeNull();
    expect(works.reread).not.toHaveBeenCalled();
    const g = gate(withdrawn(), async () => true);
    await expect(g.ask()).resolves.toBeNull();
    expect(g.reread).toHaveBeenCalledOnce();
  });

  it.each([
    ["refused", async () => false],
    ["an error", () => Promise.reject(new Error("no click"))],
  ])("%s: the add fails with the reason", async (_, answer) => {
    const g = gate(withdrawn(), answer);
    await expect(g.ask()).resolves.toMatch(/access/i);
    expect(g.reread).not.toHaveBeenCalled();
  });
});
