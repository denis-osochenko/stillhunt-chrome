// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  ACME,
  mountPanel,
  NOW,
  openAcme,
  PANEL_PEN,
  panelDateInput,
  panelDated,
  panelField,
  panelRow,
  stubWidth,
  tabSnap,
} from "@@/test/helpers/board";
import { must } from "@@/test/helpers/must";
import { rowKey } from "@/tracker/keys";

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  location.hash = "";
  stubWidth(1280);
  await fakeBrowser.storage.local.clear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("Card panel", () => {
  it("an Updated on conflict that answers after another card opened is not shown there", async () => {
    const releases: ((v: unknown) => void)[] = [];
    mountPanel(
      panelDated([
        panelRow("Acme", ["Saved"], 2),
        panelRow("Globex", ["Saved"], 3),
      ]),
      {
        "tracker.updateCells": () => new Promise((r) => releases.push(r)),
      },
    );
    const open = async (name: string) =>
      fireEvent.click(must((await screen.findByText(name)).closest("button")));
    await open("Acme");
    await screen.findByRole("dialog", { name: "Job details" });
    await fireEvent.click(screen.getByRole("button", { name: PANEL_PEN }));
    await fireEvent.input(panelDateInput(), {
      target: { value: "2026-12-01" },
    });
    await fireEvent.keyDown(panelDateInput(), { key: "Enter" });
    await waitFor(() => expect(releases).toHaveLength(1));
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await open("Globex");
    await waitFor(() => expect(panelField("Company").value).toBe("Globex"));
    releases[0]?.({
      status: "failed",
      error: { code: "Conflict", message: "x", current: { "Updated on": "x" } },
    });
    await new Promise((r) => setTimeout(r, 0));
    expect(screen.queryByText("Changed in the sheet.")).toBeNull();
  });

  it("text typed during an in-flight save is saved when it answers", async () => {
    const releases: ((v: unknown) => void)[] = [];
    const t = mountPanel(tabSnap([ACME()]), {
      "tracker.updateCells": () => new Promise((r) => releases.push(r)),
    });
    await openAcme();
    await fireEvent.input(panelField("Salary"), { target: { value: "120k" } });
    await fireEvent.blur(panelField("Salary"));
    await waitFor(() => expect(releases).toHaveLength(1));
    await fireEvent.input(panelField("Salary"), { target: { value: "130k" } });
    await fireEvent.blur(panelField("Salary"));
    expect(t.calls("tracker.updateCells")).toHaveLength(1);
    releases[0]?.({ status: "done", result: {} });
    await waitFor(() => expect(t.calls("tracker.updateCells")).toHaveLength(2));
    expect(t.calls("tracker.updateCells")[1]).toMatchObject({
      changes: { Salary: "130k" },
      expected: { Salary: "120k" },
    });
    releases[1]?.({ status: "done", result: {} });
  });

  it("a follow-up save after the panel moved to another card names its own row", async () => {
    const releases: ((v: unknown) => void)[] = [];
    const t = mountPanel(
      tabSnap([
        panelRow("Acme", ["Saved"], 2),
        panelRow("Globex", ["Saved"], 3),
      ]),
      {
        "tracker.updateCells": () => new Promise((r) => releases.push(r)),
      },
    );
    const open = async (name: string) =>
      fireEvent.click(must((await screen.findByText(name)).closest("button")));
    await open("Acme");
    await screen.findByRole("dialog", { name: "Job details" });
    await fireEvent.input(panelField("Salary"), { target: { value: "1" } });
    await fireEvent.blur(panelField("Salary"));
    await waitFor(() => expect(releases).toHaveLength(1));
    await fireEvent.input(panelField("Salary"), { target: { value: "2" } });
    await fireEvent.blur(panelField("Salary"));
    await fireEvent.click(screen.getByRole("button", { name: "Close" }));
    await open("Globex");
    await waitFor(() => expect(panelField("Company").value).toBe("Globex"));
    releases[0]?.({ status: "done", result: {} });
    await waitFor(() =>
      expect(t.calls("tracker.updateCells").length).toBeGreaterThan(1),
    );
    const refs = t
      .calls("tracker.updateCells")
      .map((p) => (p as { ref: { key: string } }).ref.key);
    expect(refs).toEqual([rowKey("Acme", ""), rowKey("Acme", "")]);
    releases[1]?.({ status: "done", result: {} });
  });

  it.each([
    ["is still being saved", false],
    ["was saved meanwhile", true],
  ])(
    "a follow-up save goes to its own row when the new Company %s",
    async (_, saved) => {
      const releases: ((v: unknown) => void)[] = [];
      const t = mountPanel(tabSnap([panelRow("Acme", ["Saved"], 2)]), {
        "tracker.updateCells": () => new Promise((r) => releases.push(r)),
      });
      const type = async (field: string, value: string) => {
        await fireEvent.input(panelField(field), { target: { value } });
        await fireEvent.blur(panelField(field));
      };
      await openAcme();
      await type("Salary", "1");
      await waitFor(() => expect(releases).toHaveLength(1));
      await type("Salary", "2");
      await type("Company", "A2");
      await waitFor(() => expect(releases).toHaveLength(2));
      if (saved) {
        t.set(tabSnap([panelRow("A2", ["Saved"], 2)]));
        releases[1]?.({ status: "done", result: {} });
        await new Promise((r) => setTimeout(r, 0));
      }
      releases[0]?.({ status: "done", result: {} });
      await waitFor(() => expect(releases).toHaveLength(3));
      expect(t.calls("tracker.updateCells")[2]).toMatchObject({
        ref: { key: rowKey("A2", "") },
        changes: { Salary: "2" },
        expected: { Salary: "1" },
      });
      for (const r of releases) r({ status: "done", result: {} });
    },
  );

  it("a follow-up save goes to the old name again when the new Company was refused", async () => {
    const releases: ((v: unknown) => void)[] = [];
    const t = mountPanel(tabSnap([panelRow("Acme", ["Saved"], 2)]), {
      "tracker.updateCells": () => new Promise((r) => releases.push(r)),
    });
    const type = async (field: string, value: string) => {
      await fireEvent.input(panelField(field), { target: { value } });
      await fireEvent.blur(panelField(field));
    };
    await openAcme();
    await type("Salary", "1");
    await waitFor(() => expect(releases).toHaveLength(1));
    await type("Salary", "2");
    await type("Company", "A2");
    await waitFor(() => expect(releases).toHaveLength(2));
    releases[1]?.({
      status: "failed",
      error: { code: "Duplicate", message: "x" },
    });
    await new Promise((r) => setTimeout(r, 0));
    releases[0]?.({ status: "done", result: {} });
    await waitFor(() => expect(releases).toHaveLength(3));
    expect(t.calls("tracker.updateCells")[2]).toMatchObject({
      ref: { key: rowKey("Acme", "") },
      changes: { Salary: "2" },
    });
    releases[2]?.({ status: "done", result: {} });
  });

  it("a Company follow-up after a rename goes to the new key with the new text", async () => {
    const releases: ((v: unknown) => void)[] = [];
    const t = mountPanel(tabSnap([panelRow("Acme", ["Saved"], 2)]), {
      "tracker.updateCells": () => new Promise((r) => releases.push(r)),
    });
    await openAcme();
    await fireEvent.input(panelField("Company"), { target: { value: "A2" } });
    await fireEvent.blur(panelField("Company"));
    await waitFor(() => expect(releases).toHaveLength(1));
    await fireEvent.input(panelField("Company"), { target: { value: "A3" } });
    await fireEvent.blur(panelField("Company"));
    t.set(tabSnap([panelRow("A2", ["Saved"], 2)]));
    releases[0]?.({ status: "done", result: {} });
    await waitFor(() => expect(releases).toHaveLength(2));
    expect(t.calls("tracker.updateCells")[1]).toMatchObject({
      ref: { key: rowKey("A2", "") },
      changes: { Company: "A3" },
      expected: { Company: "A2" },
    });
    releases[1]?.({ status: "done", result: {} });
  });
});
