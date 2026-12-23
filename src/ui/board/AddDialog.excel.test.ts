// @vitest-environment happy-dom
import { fireEvent, screen, within } from "@testing-library/svelte";
import { beforeEach, describe, expect, it } from "vitest";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { columnRows, mount, tabSnap } from "@@/test/helpers/board";

beforeEach(() => {
  fakeBrowser.reset();
  location.hash = "";
});

describe("Add job dialog for an Excel file", () => {
  it("says to close the dialog and open the card, with no link to the sheet", async () => {
    mount(
      tabSnap(columnRows(), {
        backend: "excel",
        source: { name: "Jobs.xlsx", id: "h1" },
      }),
    );
    await fireEvent.click(
      await screen.findByRole("button", { name: "Add job" }),
    );
    const dialog = await screen.findByRole("dialog");
    const company = await within(dialog).findByLabelText("Company");
    await fireEvent.input(company, { target: { value: "Acme" } });
    expect(
      await within(dialog).findByText(
        "Change the company or title to add a different role. To update this one, close this and open its card.",
      ),
    ).toBeTruthy();
    expect(
      within(dialog).queryByRole("button", { name: "Open sheet" }),
    ).toBeNull();
  });
});
