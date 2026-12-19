// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  mountPanel,
  NOW,
  openAcme,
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

describe("the panel follows its row", () => {
  const plain = (company: string, n: number) =>
    panelRow(company, ["Saved"], n, { notes: "hello", salary: "100k" });
  const refresh = () =>
    fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  const updates = (t: ReturnType<typeof mountPanel>) =>
    t.calls("tracker.updateCells") as {
      ref: { key: string };
      changes: Record<string, string>;
    }[];

  it("a second edit after a Company rename is saved to the renamed row", async () => {
    const t = mountPanel(tabSnap([plain("Acme", 2)]));
    await openAcme();
    await fireEvent.input(panelField("Company"), {
      target: { value: "Acme Inc" },
    });
    t.set(tabSnap([plain("Acme Inc", 2)]));
    await fireEvent.blur(panelField("Company"));
    await waitFor(() => expect(updates(t)).toHaveLength(1));
    await refresh();
    await waitFor(() => expect(panelField("Company").value).toBe("Acme Inc"));
    await fireEvent.input(panelField("Company"), {
      target: { value: "Acme Corp" },
    });
    t.set(tabSnap([plain("Acme Corp", 2)]));
    await fireEvent.blur(panelField("Company"));
    await waitFor(() => expect(updates(t)).toHaveLength(2));
    expect(updates(t)[1]?.ref.key).toBe(rowKey("Acme Inc", ""));
    await waitFor(() => expect(panelField("Company").value).toBe("Acme Corp"));
    expect(
      screen.queryByText("This job is no longer in the tracker."),
    ).toBeNull();
  });

  it("Notes, rename, Notes again saves the third edit", async () => {
    const t = mountPanel(tabSnap([plain("Acme", 2)]));
    await openAcme();
    await fireEvent.input(panelField("Notes"), { target: { value: "one" } });
    await fireEvent.blur(panelField("Notes"));
    await waitFor(() => expect(updates(t)).toHaveLength(1));
    await fireEvent.input(panelField("Company"), {
      target: { value: "Acme Inc" },
    });
    t.set(tabSnap([{ ...plain("Acme Inc", 2), notes: "one" }]));
    await fireEvent.blur(panelField("Company"));
    await waitFor(() => expect(updates(t)).toHaveLength(2));
    await refresh();
    await waitFor(() => expect(panelField("Company").value).toBe("Acme Inc"));
    await fireEvent.input(panelField("Notes"), { target: { value: "three" } });
    await fireEvent.blur(panelField("Notes"));
    await waitFor(() => expect(updates(t)).toHaveLength(3));
    expect(updates(t)[2]).toMatchObject({
      ref: { key: rowKey("Acme Inc", "") },
      changes: { Notes: "three" },
    });
  });

  it("text being typed survives a re-sort", async () => {
    const t = mountPanel(tabSnap([plain("Zed", 2), plain("Acme", 3)]));
    await openAcme();
    panelField("Notes").focus();
    await fireEvent.input(panelField("Notes"), { target: { value: "typing" } });
    t.set(tabSnap([plain("Acme", 2), plain("Zed", 3)]));
    await refresh();
    await new Promise((r) => setTimeout(r, 0));
    expect(panelField("Notes").value).toBe("typing");
    expect(document.activeElement).toBe(panelField("Notes"));
    await fireEvent.blur(panelField("Notes"));
    await waitFor(() => expect(updates(t)).toHaveLength(1));
    expect(updates(t)[0]).toMatchObject({
      ref: { key: rowKey("Acme", ""), rowNumber: 2 },
      changes: { Notes: "typing" },
    });
  });

  it("the panel of a card the search hides keeps its column name and says Waiting to save", async () => {
    mountPanel(
      tabSnap([plain("Acme", 2)], {
        pending: [
          {
            id: "p1",
            type: "updateCells",
            key: rowKey("Acme", ""),
            changes: { Salary: "1" },
            attempts: 2,
          },
        ],
      }),
    );
    await openAcme();
    const col = () =>
      screen.getByRole("dialog").querySelector(".col")?.textContent;
    expect(col()).toBe("Saved");
    await fireEvent.input(screen.getByLabelText("Search jobs"), {
      target: { value: "zzz" },
    });
    await waitFor(() => expect(screen.queryAllByText("Acme")).toHaveLength(0));
    expect(col()).toBe("Saved");
    expect(document.querySelector("footer")?.textContent?.trim()).toBe(
      "Waiting to save",
    );
  });

  it("a late save answers after a rename", async () => {
    const releases: ((v: unknown) => void)[] = [];
    const t = mountPanel(tabSnap([plain("Acme", 2)]), {
      "tracker.updateCells": () => new Promise((r) => releases.push(r)),
    });
    await openAcme();
    await fireEvent.input(panelField("Notes"), { target: { value: "one" } });
    await fireEvent.blur(panelField("Notes"));
    await waitFor(() => expect(releases).toHaveLength(1));
    await fireEvent.input(panelField("Notes"), { target: { value: "two" } });
    await fireEvent.blur(panelField("Notes"));
    await fireEvent.input(panelField("Company"), {
      target: { value: "Acme Inc" },
    });
    t.set(tabSnap([plain("Acme Inc", 2)]));
    await fireEvent.blur(panelField("Company"));
    await waitFor(() => expect(releases).toHaveLength(2));
    releases[0]?.({
      status: "failed",
      error: { code: "Offline", message: "x" },
    });
    await waitFor(() => expect(releases).toHaveLength(3));
    expect(updates(t)[2]).toMatchObject({
      ref: { key: rowKey("Acme Inc", "") },
      changes: { Notes: "two" },
    });
    releases[1]?.({ status: "done", result: {} });
    releases[2]?.({ status: "done", result: {} });
    await waitFor(() =>
      expect(document.querySelector("footer")?.textContent).toContain("Saved"),
    );
  });

  it("a save from an earlier open does not change the footer of the card open now", async () => {
    const releases: ((v: unknown) => void)[] = [];
    const t = mountPanel(tabSnap([plain("Acme", 2), plain("Globex", 3)]), {
      "tracker.updateCells": () => new Promise((r) => releases.push(r)),
    });
    const footer = () => document.querySelector("footer")?.textContent;
    await openAcme();
    await fireEvent.input(panelField("Salary"), { target: { value: "1" } });
    await fireEvent.blur(panelField("Salary"));
    await waitFor(() => expect(releases).toHaveLength(1));
    await fireEvent.click(
      must((await screen.findByText("Globex")).closest("button")),
    );
    await waitFor(() => expect(panelField("Company").value).toBe("Globex"));
    expect(footer()).toContain("Saved");
    releases[0]?.({
      status: "failed",
      error: { code: "Offline", message: "x" },
    });
    expect(
      await screen.findByText(/change to Acme couldn't be saved/i),
    ).toBeTruthy();
    expect(footer()).toContain("Saved");
    expect(footer()).not.toContain("Can't reach");
    expect(updates(t)).toHaveLength(1);
  });

  it("an edit in a card opened after another saves to that card", async () => {
    const t = mountPanel(tabSnap([plain("Acme", 2), plain("Globex", 3)]));
    await openAcme();
    await fireEvent.click(
      must((await screen.findByText("Globex")).closest("button")),
    );
    await waitFor(() => expect(panelField("Company").value).toBe("Globex"));
    await fireEvent.input(panelField("Notes"), { target: { value: "n" } });
    await fireEvent.blur(panelField("Notes"));
    await waitFor(() => expect(updates(t)).toHaveLength(1));
    expect(updates(t)[0]?.ref.key).toBe(rowKey("Globex", ""));
  });
});
