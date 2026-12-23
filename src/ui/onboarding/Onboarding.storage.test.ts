// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { fakeExcelFiles } from "@@/test/helpers/services";
import { click, setup, setupGoogle } from "@@/test/helpers/onboarding";

const choice = (name: string) => screen.getByRole("button", { name });

describe("Onboarding: the storage choice (excel PRD §4.1)", () => {
  it("is the first step, with the Excel file card first and tagged Recommended", () => {
    setup();
    expect(
      screen.getByRole("heading", { name: "Where should your tracker live?" }),
    ).toBeTruthy();
    const names = screen
      .getAllByRole("button")
      .map((b) => b.getAttribute("aria-labelledby"));
    expect(names).toEqual(["storage-excel-title", "storage-google-title"]);
    expect(screen.getByText("Recommended")).toBeTruthy();
    expect(choice("Excel file").hasAttribute("disabled")).toBe(false);
  });

  it("makes no request to Google (M14): no sign-in check, no picker", () => {
    const { getToken, spreadsheet, rpc } = setup();
    expect(getToken).not.toHaveBeenCalled();
    expect(spreadsheet).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("disables the Excel card where the browser has no file pickers, and tags Google Sheets", () => {
    setup({ files: fakeExcelFiles({ supported: vi.fn(() => false) }) });
    expect(choice("Excel file").hasAttribute("disabled")).toBe(true);
    expect(
      screen.getByText(
        `This browser doesn't let ${PRODUCT_NAME} open files. Use Google Sheets, or Google Chrome.`,
      ),
    ).toBeTruthy();
    expect(screen.getByText("Recommended")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Google Sheets" }).textContent,
    ).toContain("Recommended");
  });

  it("Excel file goes to Create or open; Back returns to the choice", async () => {
    setup();
    await click("Excel file");
    expect(
      await screen.findByRole("heading", {
        name: "Create or open your Excel tracker",
      }),
    ).toBeTruthy();
    await click("Back");
    expect(
      screen.getByRole("heading", { name: "Where should your tracker live?" }),
    ).toBeTruthy();
  });

  it("Google Sheets goes to the sign-in when there is no valid sign-in", async () => {
    setup();
    await click("Google Sheets");
    expect(
      await screen.findByRole("heading", {
        name: "Connect your Google account",
      }),
    ).toBeTruthy();
  });

  it("Google Sheets goes straight to the choice when already signed in", async () => {
    const { getToken } = await setupGoogle({
      getToken: vi.fn(async () => "tok"),
    });
    expect(getToken).toHaveBeenCalledWith(false);
    expect(
      await screen.findByRole("heading", {
        name: "Start a new tracker or use one you already have?",
      }),
    ).toBeTruthy();
  });

  it("Back on the Google sign-in returns to the storage choice", async () => {
    setup();
    await click("Google Sheets");
    await click("Back");
    expect(
      await screen.findByRole("heading", {
        name: "Where should your tracker live?",
      }),
    ).toBeTruthy();
  });

  it("says you can switch later in Settings, but not when set-up is a switch", () => {
    const { unmount } = setup();
    expect(screen.getByText("You can switch later in Settings.")).toBeTruthy();
    unmount();
    setup({ extra: { currentBackend: "google-sheets" } });
    expect(screen.queryByText("You can switch later in Settings.")).toBeNull();
  });

  it("Cancel is offered only when set-up can be left, and calls onCancel", async () => {
    const onCancel = vi.fn();
    setup({ extra: { onCancel } });
    await fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("without onCancel there is no Cancel", () => {
    setup();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  });

  it("a switch explains that the current tracker stays, with the way to move a Google Sheet", async () => {
    setup({ extra: { currentBackend: "google-sheets" } });
    expect(
      screen.getByText(
        /Your current tracker stays where it is\. To bring its jobs along, open a copy of it as an existing tracker\./,
      ),
    ).toBeTruthy();
    await fireEvent.click(
      screen.getByText("How to move a Google Sheet to Excel"),
    );
    expect(
      screen.getByText(
        /In Google Sheets choose File > Download > Microsoft Excel \(\.xlsx\), save it where you want to keep it, then open it here\./,
      ),
    ).toBeTruthy();
  });

  it("a stored Excel tracker this computer has no file for starts at Create or open, naming the file", () => {
    setup({ extra: { storedFile: { name: "Job tracker 2026-12.xlsx" } } });
    expect(
      screen.getByRole("heading", {
        name: "Create or open your Excel tracker",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        "Your tracker is the Excel file “Job tracker 2026-12.xlsx”. Open it on this computer.",
      ),
    ).toBeTruthy();
  });
});
