// @vitest-environment happy-dom
import { fireEvent, screen, within } from "@testing-library/svelte";
import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { card, columnRows, mount, tabSnap } from "@@/test/helpers/board";

const excelSnap = (over = {}) =>
  tabSnap(columnRows(), {
    backend: "excel",
    source: { name: "Jobs.xlsx", id: "h1" },
    ...over,
  });

beforeEach(() => {
  fakeBrowser.reset();
  location.hash = "";
});

describe("card menu for an Excel file", () => {
  it("has no link to a row in a sheet; Open details stays", async () => {
    mount(excelSnap());
    await screen.findByText("Acme");
    await fireEvent.click(
      within(card("Acme")).getByRole("button", { name: "Card menu" }),
    );
    const menu = within(card("Acme")).getByRole("menu");
    expect(
      within(menu).queryByRole("menuitem", { name: "Open row in sheet ↗" }),
    ).toBeNull();
    expect(
      within(menu).getByRole("menuitem", { name: "Open details" }),
    ).toBeTruthy();
  });
});
