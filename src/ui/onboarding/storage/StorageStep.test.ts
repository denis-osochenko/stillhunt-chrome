// @vitest-environment happy-dom
import { screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { excelSnapshot } from "@@/test/helpers/excel-snapshot";
import { click, setup, snap } from "@@/test/helpers/onboarding";

const cards = () => screen.getAllByRole<HTMLButtonElement>("button");

describe("the storage choice", () => {
  it("comes first, Excel first and recommended, and asks Google nothing", async () => {
    const s = setup({ storage: null });
    await screen.findByRole("heading", {
      name: "Where should your tracker live?",
    });
    const [excel, sheets] = cards();
    expect(excel?.textContent).toMatch(/Excel file\s*Recommended/);
    expect(sheets?.textContent).toMatch(/Google Sheets/);
    expect(sheets?.textContent).not.toContain("Recommended");
    expect(screen.getByText("You can switch later in Settings.")).toBeDefined();
    expect(s.getToken).not.toHaveBeenCalled();
    expect(s.rpc).not.toHaveBeenCalled();
  });

  it("a browser without file access offers Google Sheets only", async () => {
    setup({ storage: null, files: { supported: () => false } });
    const [excel, sheets] = cards();
    expect(excel?.disabled).toBe(true);
    expect(excel?.textContent.replace(/\s+/g, " ")).toContain(
      `This browser doesn't let ${PRODUCT_NAME} open files. Use Google Sheets, or Google Chrome.`,
    );
    expect(excel?.textContent).not.toContain("Recommended");
    expect(sheets?.textContent).toContain("Recommended");
  });

  it("Google Sheets leads to the sign-in; Back returns, also from the Excel side", async () => {
    setup({ storage: null });
    await click("Google Sheets");
    await screen.findByRole("button", { name: "Sign in with Google" });
    await click("Back");
    await click("Excel file");
    expect(screen.queryByText("Wrong Google account?")).toBeNull();
    expect(
      screen.getByText(/^Don't edit this file in Excel while you use/).tagName,
    ).toBe("STRONG");
    await click("Back");
    await screen.findByRole("button", { name: "Excel file" });
  });

  it("a signed-in user goes on at once", async () => {
    setup({ storage: "Google Sheets", getToken: vi.fn(async () => "tok") });
    await screen.findByText("Wrong Google account?");
  });

  it.each([
    ["a Google sheet", snap()],
    ["an Excel file", excelSnapshot()],
  ])(
    "a switch from %s explains how to bring the jobs along",
    async (_, current) => {
      const onCancel = vi.fn();
      setup({ storage: null, extra: { current, onCancel } });
      expect(
        screen.getByText(/^Your current tracker stays where it is\./),
      ).toBeDefined();
      expect(
        screen
          .getByText("How to move a Google Sheet to Excel")
          .closest("details"),
      ).not.toBeNull();
      await click("Cancel");
      expect(onCancel).toHaveBeenCalledTimes(1);
    },
  );
});
