// @vitest-environment happy-dom
import { PRODUCT_NAME } from "@/config";
import { cleanup, screen } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import { click, setup } from "@@/test/helpers/onboarding";

afterEach(cleanup);
const button = (name: string) => screen.getByRole("button", { name });
const described = (name: string) =>
  document
    .getElementById(button(name).getAttribute("aria-describedby") ?? "")
    ?.textContent?.trim();
const OTHERS =
  "This changes the tracker on every computer that uses this Chrome profile.";

it("offers a new file or one the user has, with the warning about Excel", async () => {
  setup({ at: "storage" });
  await click("Excel file");
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
    "Start a new tracker or use one you already have?",
  );
  expect(described("Create a new tracker")).toBe(
    "A new Excel file, set up and ready. Name and place come next.",
  );
  expect(described("Open an existing tracker")).toBe(
    "Pick an Excel file you already use.",
  );
  expect(
    screen.getByText(
      `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
    ).tagName,
  ).toBe("STRONG");
  expect(screen.queryByText(/Google account/)).toBeNull();
  expect(screen.queryByText(OTHERS)).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  await click("Back");
  expect(screen.getByText("Where should your tracker live?")).toBeTruthy();
});

it("when switching, says that every computer follows", async () => {
  const onCancel = vi.fn();
  setup({
    at: "storage",
    extra: {
      onCancel,
      current: { backend: "google-sheets", name: "Mine", notHere: false },
    },
  });
  await click("Excel file");
  expect(screen.getByText(OTHERS)).toBeTruthy();
  await click("Cancel");
  expect(onCancel).toHaveBeenCalledTimes(1);
});

it("on a computer that never opened the file, names it", () => {
  setup({
    at: "storage",
    extra: {
      start: "excelChoose",
      current: { backend: "excel", name: "Jobs.xlsx", notHere: true },
    },
  });
  expect(screen.getByRole("status").textContent).toBe(
    "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
  );
  expect(screen.queryByText(OTHERS)).toBeNull();
});
