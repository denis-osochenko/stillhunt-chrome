// @vitest-environment happy-dom
import { PRODUCT_NAME } from "@/config";
import { cleanup, screen } from "@testing-library/svelte";
import { afterEach, expect, it, vi } from "vitest";
import { fileProblem } from "@/backends/excel/problem";
import {
  TRACKER_PREVIEW,
  click,
  setup,
  snap,
} from "@@/test/helpers/onboarding";

afterEach(cleanup);
const names = () => screen.getAllByRole("button").map((b) => b.textContent);
const open = async () => {
  await click("Excel file");
  await click("Open an existing tracker");
};

it("without access: why it is needed, Try again and Pick another", async () => {
  const ask = vi.fn(async () => false);
  const { files } = setup({ at: "storage", files: { ask } });
  await open();
  expect((await screen.findByRole("alert")).textContent?.trim()).toBe(
    `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
  );
  expect(names().map((n) => n?.trim())).toEqual([
    "Try again",
    "Pick another",
    "Back",
  ]);
  await click("Try again");
  expect(ask).toHaveBeenCalledTimes(2);
  await click("Pick another");
  expect(files.pickExisting).toHaveBeenCalledTimes(2);
});

it("a refused file: its message, and Back to the choice", async () => {
  setup({
    at: "storage",
    rpc: vi.fn(async () => {
      throw fileProblem("Jobs.xlsx", "password");
    }),
  });
  await open();
  expect((await screen.findByRole("alert")).textContent).toBe(
    `“Jobs.xlsx” has a password, so ${PRODUCT_NAME} can't read it. Remove the password in Excel, or pick another file.`,
  );
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
    "Can't use this file",
  );
  expect(names().map((n) => n?.trim())).toEqual(["Pick another", "Back"]);
  await click("Back");
  expect(
    screen.getByRole("button", { name: "Create a new tracker" }),
  ).toBeTruthy();
});

it("a file that is no tracker yet is previewed with “Use this file”", async () => {
  const { rpc } = setup({
    at: "storage",
    rpc: vi.fn(async (m: string) =>
      m === "tracker.inspect"
        ? {
            ...TRACKER_PREVIEW,
            isTracker: false,
            missingTabs: ["Settings"],
            dataRows: 2,
          }
        : snap({ backend: "excel" }),
    ),
  });
  await open();
  await screen.findByText(/It has 2 rows; nothing is removed/);
  expect(rpc).not.toHaveBeenCalledWith("tracker.open", expect.anything());
  await click("Use this file");
  expect(rpc).toHaveBeenCalledWith("tracker.open", {
    type: "excel",
    fileId: "old-file",
    name: "Jobs.xlsx",
  });
});
