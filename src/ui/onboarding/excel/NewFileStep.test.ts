// @vitest-environment happy-dom
import { cleanup, fireEvent, screen } from "@testing-library/svelte";
import { afterEach, expect, it } from "vitest";
import {
  click,
  created,
  defaultTitle,
  setup,
  skipSites,
  snap,
} from "@@/test/helpers/onboarding";
import { vi } from "vitest";

afterEach(cleanup);

const text = (s: string) =>
  screen.getByText(
    (_, el) => el?.textContent?.replace(/\s+/g, " ").trim() === s,
    { selector: "p" },
  );

async function form(over = {}) {
  const s = setup({ at: "storage", ...over });
  await click("Excel file");
  await click("Create a new tracker");
  return { ...s, name: screen.getByLabelText("File name") as HTMLInputElement };
}

it("asks for status mode and name, with the tip and the warning", async () => {
  const { name } = await form();
  expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(
    "New tracker",
  );
  expect(name.value).toBe(defaultTitle);
  expect(screen.getByText(".xlsx")).toBeTruthy();
  expect(screen.getByLabelText(/Status history/)).toHaveProperty(
    "checked",
    true,
  );
  expect(screen.getByText("Tip: save it in a synced folder")).toBeTruthy();
  expect(
    text(
      "Keeping it backed up and in sync is up to you. The easy way: save it in a folder your cloud storage already syncs, such as Google Drive, OneDrive, Dropbox or iCloud Drive.",
    ),
  ).toBeTruthy();
  expect(
    text(
      "Already have a tracker file? Go Back and open it; saving over it erases it.",
    ),
  ).toBeTruthy();
  await click("Back");
  expect(
    screen.getByRole("button", { name: "Open an existing tracker" }),
  ).toBeTruthy();
});

it("a blank name disables the button and Enter does nothing", async () => {
  const { name, files } = await form();
  await fireEvent.input(name, { target: { value: " " } });
  expect(
    screen.getByRole("button", { name: "Choose where to save" }),
  ).toHaveProperty("disabled", true);
  await fireEvent.submit(name.closest("form") as HTMLFormElement);
  expect(files.pickNew).not.toHaveBeenCalled();
});

it("saves, connects and ends on Done with the notes and no link", async () => {
  const snapshot = snap({
    backend: "excel",
    source: { id: "new-file", name: "Mine.xlsx" },
  });
  const { name, files, getToken } = await form({
    rpc: vi.fn(async (m: string) =>
      m === "tracker.create" ? { ...created(), snapshot } : snapshot,
    ),
    extra: { onFinished: vi.fn() },
  });
  await fireEvent.input(name, { target: { value: "Mine" } });
  await click("Choose where to save");
  expect(files.pickNew).toHaveBeenCalledWith("Mine.xlsx");
  await skipSites();
  expect(screen.getByText("All set")).toBeTruthy();
  expect(text("Tracker: Mine.xlsx")).toBeTruthy();
  expect(
    screen.getByRole("list", { name: "Good to know" }).children,
  ).toHaveLength(3);
  expect(screen.queryByRole("link")).toBeNull();
  expect(screen.getByRole("button", { name: "Open board" })).toBeTruthy();
  expect(getToken).not.toHaveBeenCalled();
});
