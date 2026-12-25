// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { click, setup, snap } from "@@/test/helpers/onboarding";
import { fakeFileServices } from "@@/test/helpers/services";

afterEach(() => {
  document.title = "";
});

const heading = (name: string) => screen.findByRole("heading", { name });
const STORAGE = "Where should your tracker live?";
const excelCard = () => screen.getByRole("button", { name: "Excel file" });
const googleCard = () => screen.getByRole("button", { name: "Google Sheets" });
const described = (b: HTMLElement) =>
  document
    .getElementById(b.getAttribute("aria-describedby") ?? "")
    ?.textContent?.replace(/\s+/g, " ")
    .trim();

describe("Onboarding storage choice", () => {
  it("is the first step, with both cards and the texts of PRD §4.1", async () => {
    setup({ stay: true });
    const h = await heading(STORAGE);
    expect(document.activeElement).toBe(h);
    expect(document.title).toBe(`${PRODUCT_NAME} – ${STORAGE}`);
    expect(
      screen.getByText(
        "Either way it's yours: a normal spreadsheet you can open, edit and keep.",
      ),
    ).toBeTruthy();
    expect(described(excelCard())).toBe(
      "Recommended A file on your computer. Changes save almost instantly, with no limits and no Google sign-in. Backup and sync are up to you: keep it in a folder your cloud storage syncs, such as Google Drive, OneDrive or Dropbox.",
    );
    expect(described(googleCard())).toBe(
      "A sheet in your Google Drive. Nothing to install, and it opens on any device. Changes take a moment, and Google limits how many you can make per minute. Needs a Google sign-in.",
    );
    expect(screen.getByText("You can switch later in Settings.")).toBeTruthy();
    expect(screen.getByText(/^Step 1 of 3/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
    expect(screen.queryByText(/Your current tracker stays/)).toBeNull();
  });

  it("asks nothing of Google until the Google Sheets card is clicked", async () => {
    const { getToken, rpc } = setup({ stay: true });
    await heading(STORAGE);
    await fireEvent.click(excelCard());
    await screen.findByRole("button", { name: /Create a new tracker/ });
    await click("Back");
    await heading(STORAGE);
    expect(getToken).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    await fireEvent.click(googleCard());
    await screen.findByRole("button", { name: /Sign in with Google/ });
    expect(getToken.mock.calls).toEqual([[false]]);
  });

  it("goes back to the choice from sign-in", async () => {
    setup();
    await screen.findByRole("button", { name: /Sign in with Google/ });
    await click("Back");
    await heading(STORAGE);
  });

  it("goes back to the choice from Google's Create or open", async () => {
    setup({ getToken: vi.fn(async () => "tok") });
    await screen.findByRole("button", { name: /Create a new tracker/ });
    await click("Back");
    await heading(STORAGE);
  });

  it("disables Excel and tags Google Sheets in a browser without file dialogs", async () => {
    setup({
      stay: true,
      files: fakeFileServices({ supported: vi.fn(() => false) }),
    });
    await heading(STORAGE);
    expect((excelCard() as HTMLButtonElement).disabled).toBe(true);
    expect(described(excelCard())).toBe(
      `This browser doesn't let ${PRODUCT_NAME} open files. Use Google Sheets, or Google Chrome.`,
    );
    expect(described(googleCard())).toMatch(/^Recommended A sheet/);
  });

  it("says what switching means when a tracker is connected, and offers Cancel", async () => {
    const onCancel = vi.fn();
    setup({ stay: true, extra: { current: snap(), onCancel } });
    await heading(STORAGE);
    expect(
      screen.getByText(
        "Your current tracker stays where it is. To bring its jobs along, open a copy of it as an existing tracker.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("How to move a Google Sheet to Excel").tagName,
    ).toBe("SUMMARY");
    expect(
      screen.getByText(
        /File > Download > Microsoft Excel \(\.xlsx\), save it where you want to keep it/,
      ),
    ).toBeTruthy();
    await click("Cancel");
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["no tracker", snap({ backend: null, source: null })],
    [
      "a NotConfigured tracker",
      snap({ error: { code: "NotConfigured", message: "none" } }),
    ],
  ])("does not speak of switching with %s", async (_, current) => {
    setup({ stay: true, extra: { current } });
    await heading(STORAGE);
    expect(screen.queryByText(/Your current tracker stays/)).toBeNull();
    await fireEvent.click(excelCard());
    await screen.findByRole("button", { name: /Create a new tracker/ });
    expect(screen.queryByText(/every computer/)).toBeNull();
  });

  it("warns before a switch to Excel that every computer changes, but not before Google", async () => {
    const WARNING =
      "This changes the tracker on every computer that uses this Chrome profile.";
    setup({
      stay: true,
      getToken: vi.fn(async () => "tok"),
      extra: { current: snap() },
    });
    await heading(STORAGE);
    await fireEvent.click(excelCard());
    expect(await screen.findByText(WARNING)).toBeTruthy();
    await click("Back");
    await heading(STORAGE);
    await fireEvent.click(googleCard());
    await screen.findByRole("button", { name: /Create a new tracker/ });
    expect(screen.queryByText(WARNING)).toBeNull();
  });
});
