// @vitest-environment happy-dom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/svelte";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import {
  ACME,
  mountPanel,
  NOW,
  openAcme,
  panelDialog,
  panelField,
  panelRow,
  stubWidth,
  tabSnap,
} from "@@/test/helpers/board";
import { must } from "@@/test/helpers/must";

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

describe("a press outside the panel", () => {
  const press = (el: Element) => fireEvent.pointerDown(el);

  it("on the board background (a column or the gap between) closes it", async () => {
    mountPanel(tabSnap([ACME(), panelRow("Globex", ["Applied"], 3)]));
    await openAcme();
    const board = must(document.querySelector("main.board"));
    await press(must(board.querySelector(".col")));
    await waitFor(() => expect(panelDialog()).toBeNull());
    await openAcme();
    await press(board);
    await waitFor(() => expect(panelDialog()).toBeNull());
  });

  it("on a card, inside the panel or in the header bar keeps it open", async () => {
    mountPanel(tabSnap([ACME(), panelRow("Globex", ["Applied"], 3)]));
    const panel = await openAcme();
    await press(must((await screen.findAllByText("Globex"))[0]));
    await press(panelField("Company"));
    await press(panel);
    await press(screen.getByRole("searchbox", { name: "Search jobs" }));
    expect(panelDialog()).not.toBeNull();
  });

  it("while a menu is open above it closes only that layer, not the panel", async () => {
    mountPanel(tabSnap([ACME()]));
    await openAcme();
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    document.body.append(menu);
    await press(must(document.querySelector("main.board")));
    expect(panelDialog()).not.toBeNull();
    menu.remove();
  });
});
