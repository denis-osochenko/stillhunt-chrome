// @vitest-environment happy-dom
import { PRODUCT_NAME } from "@/config";
import { cleanup, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { click, setup } from "@@/test/helpers/onboarding";

afterEach(cleanup);

const card = (name: string) => screen.getByRole("button", { name });
const text = (el: Element | null) =>
  (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const description = (el: Element) =>
  (el.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => text(document.getElementById(id)))
    .join(" | ");
const current = {
  backend: "google-sheets",
  name: "My tracker",
  notHere: false,
} as const;

describe("where the tracker lives", () => {
  it("offers an Excel file first and recommends it, without asking Google", () => {
    const { getToken, rpc } = setup({ at: "storage" });
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
      "Where should your tracker live?",
    );
    expect(
      screen.getByText(
        "Either way it's yours: a normal spreadsheet you can open, edit and keep.",
      ),
    ).toBeTruthy();
    expect(screen.getAllByRole("button")).toEqual([
      card("Excel file"),
      card("Google Sheets"),
    ]);
    expect(description(card("Excel file"))).toBe(
      "Recommended | A file on your computer. Changes save almost instantly, with no limits and no Google sign-in. Backup and sync are up to you: keep it in a folder your cloud storage syncs, such as Google Drive, OneDrive or Dropbox.",
    );
    expect(description(card("Google Sheets"))).toBe(
      "A sheet in your Google Drive. Nothing to install, and it opens on any device. Changes take a moment, and Google limits how many you can make per minute. Needs a Google sign-in.",
    );
    expect(screen.getByText("You can switch later in Settings.")).toBeTruthy();
    expect(
      screen.getByText("Step 1 of 3: storage, tracker, done"),
    ).toBeTruthy();
    expect(screen.queryByText(/Your current tracker/)).toBeNull();
    expect(getToken).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a browser that opens no files: Excel is disabled with the reason, Google Sheets is recommended", async () => {
    setup({ at: "storage", files: { supported: () => false } });
    expect(card("Excel file")).toHaveProperty("disabled", true);
    expect(description(card("Excel file"))).toBe(
      `This browser doesn't let ${PRODUCT_NAME} open files. Use Google Sheets, or Google Chrome.`,
    );
    expect(description(card("Google Sheets"))).toMatch(/^Recommended \| /);
    await click("Google Sheets");
    expect(await screen.findByText("Connect your Google account")).toBeTruthy();
  });

  it("when switching: what happens to the current tracker, how to move a sheet, and Cancel", async () => {
    const onCancel = vi.fn();
    setup({ at: "storage", extra: { current, onCancel } });
    expect(
      screen.getByText(
        "Your current tracker stays where it is. To bring its jobs along, open a copy of it as an existing tracker.",
      ),
    ).toBeTruthy();
    const more = screen
      .getByText("How to move a Google Sheet to Excel")
      .closest("details");
    expect(more).toHaveProperty("open", false);
    expect(text(more)).toContain(
      "In Google Sheets choose File > Download > Microsoft Excel (.xlsx), save it where you want to keep it, then open it here.",
    );
    await click("Cancel");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
