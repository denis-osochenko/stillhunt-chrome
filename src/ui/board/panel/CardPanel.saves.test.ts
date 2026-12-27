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
import { EXCEL } from "@@/test/helpers/services";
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

  describe("in a file, where edits go one after another", () => {
    const file = () =>
      tabSnap(
        [
          panelRow("Acme", ["Saved"], 2, { title: "Engineer" }),
          panelRow("Globex", ["Saved"], 3),
        ],
        EXCEL,
      );

    it("focus returns to a card renamed just before the panel closes", async () => {
      mountPanel(file(), {
        "tracker.updateCells": () => new Promise(() => {}),
      });
      await openAcme();
      const company = panelField("Company");
      company.focus();
      await fireEvent.input(company, { target: { value: "Acme Two" } });
      await fireEvent.keyDown(window, { key: "Escape" });
      await waitFor(() =>
        expect(
          document.activeElement?.closest("article")?.textContent,
        ).toContain("Acme Two"),
      );
    });

    it("a waiting edit shows as Saving…", async () => {
      const t = mountPanel(file(), {
        "tracker.updateCells": () => new Promise(() => {}),
      });
      await openAcme();
      await fireEvent.input(panelField("Notes"), { target: { value: "a" } });
      await fireEvent.blur(panelField("Notes"));
      await fireEvent.click(screen.getByRole("button", { name: "Close" }));
      await fireEvent.click(
        must((await screen.findByText("Globex")).closest("button")),
      );
      await waitFor(() => expect(panelField("Company").value).toBe("Globex"));
      await fireEvent.input(panelField("Notes"), { target: { value: "b" } });
      await fireEvent.blur(panelField("Notes"));
      await waitFor(() =>
        expect(document.querySelector("footer")?.textContent).toContain(
          "Saving…",
        ),
      );
      expect(t.calls("tracker.updateCells")).toHaveLength(1);
    });
  });
});
