// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { fakeFiles } from "@@/test/helpers/services";
import {
  click,
  defaultTitle,
  setup as mount,
  skipSites,
  snap,
  TRACKER_PREVIEW,
  type Setup,
} from "@@/test/helpers/onboarding";

const FILE = { fileId: "id-1", name: "Jobs.xlsx" };
const excel = (over: Parameters<typeof snap>[0] = {}) =>
  snap({
    backend: "excel-file",
    source: { id: "id-1", name: "Jobs.xlsx" },
    ...over,
  });

/** The worker with an Excel tracker; `inspect` answers the preview or throws. */
const worker = (inspect: () => unknown = () => TRACKER_PREVIEW) =>
  vi.fn(async (method: string) =>
    method === "tracker.create"
      ? { snapshot: excel(), folderMoveFailed: false }
      : method === "tracker.inspect"
        ? inspect()
        : excel(),
  );
const setup = (over: Setup = {}) =>
  mount({ storage: "Excel file", rpc: worker(), ...over });
const heading = (name: string | RegExp) =>
  screen.findByRole("heading", { name });

afterEach(() => {
  document.title = "";
  vi.restoreAllMocks();
});

describe("storage choice", () => {
  it("comes first, Excel recommended, with nothing asked of Google", async () => {
    const { getToken, rpc } = mount({ storage: null });
    await heading("Where should your tracker live?");
    const cards = [...document.querySelectorAll("button.choice")];
    expect(cards.map((c) => c.querySelector(".title")?.textContent)).toEqual([
      "Excel file",
      "Google Sheets",
    ]);
    expect(cards.map((c) => c.querySelector(".tag")?.textContent)).toEqual([
      "Recommended",
      undefined,
    ]);
    expect(screen.getByText("You can switch later in Settings.")).toBeTruthy();
    expect(screen.queryByText(/Your current tracker stays/)).toBeNull();
    expect(getToken).not.toHaveBeenCalled();
    expect(rpc).not.toHaveBeenCalled();
    expect(document.title).toBe(
      `${PRODUCT_NAME} – Where should your tracker live?`,
    );
  });

  it("a browser that can't open files: the card is off and Google is recommended", () => {
    mount({ storage: null, files: fakeFiles({ supported: () => false }) });
    const card = screen.getByRole("button", {
      name: "Excel file",
    }) as HTMLButtonElement;
    expect(card.disabled).toBe(true);
    expect(card.textContent?.replace(/\s+/g, " ")).toContain(
      `This browser doesn't let ${PRODUCT_NAME} open files. Use Google Sheets, or Google Chrome.`,
    );
    expect(
      screen.getByRole("button", { name: "Google Sheets" }).textContent,
    ).toContain("Recommended");
  });

  it("a switch says what happens to the current tracker", async () => {
    mount({ storage: null, extra: { current: snap(), onCancel: vi.fn() } });
    expect(screen.getByText(/Your current tracker stays/)).toBeTruthy();
    expect(
      screen.getByText("How to move a Google Sheet to Excel"),
    ).toBeTruthy();
    await click("Excel file");
    expect(
      await screen.findByText(/changes the tracker on every computer/),
    ).toBeTruthy();
  });
});

describe("a new Excel tracker", () => {
  it("is created in the chosen file without signing in", async () => {
    const files = fakeFiles({ save: vi.fn(async () => FILE) });
    const { rpc, getToken, signOut } = setup({ files });
    expect(
      await screen.findByText(/Don't edit this file in Excel/),
    ).toBeTruthy();
    expect(screen.queryByText("Wrong Google account?")).toBeNull();
    await click("Create a new tracker");
    await heading("New tracker");
    const name = screen.getByLabelText("File name") as HTMLInputElement;
    expect(name.value).toBe(defaultTitle);
    expect(name.value).not.toContain(".xlsx");
    await fireEvent.click(screen.getByLabelText(/One status per job/));
    await fireEvent.input(name, { target: { value: "My jobs" } });
    await click("Choose where to save");
    expect(files.save).toHaveBeenCalledWith("My jobs");
    await skipSites();
    expect(rpc).toHaveBeenCalledWith("tracker.create", {
      type: "excel-file",
      fileId: "id-1",
      statusMode: "single",
    });
    expect(screen.getByText("Jobs.xlsx").closest("a")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Good to know")).toBeTruthy();
    expect(document.querySelectorAll(".notes li")).toHaveLength(3);
    expect(getToken).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("closing the dialog returns to the form as it was", async () => {
    const { rpc } = setup();
    await click("Create a new tracker");
    await fireEvent.input(await screen.findByLabelText("File name"), {
      target: { value: "My jobs" },
    });
    await click("Choose where to save");
    await heading("New tracker");
    expect((screen.getByLabelText("File name") as HTMLInputElement).value).toBe(
      "My jobs",
    );
    expect(rpc).not.toHaveBeenCalled();
    await click("Back");
    await click("Back");
    await heading("Where should your tracker live?");
  });

  it("a failed save says why; Try again writes the same file", async () => {
    let tries = 0;
    const rpc = vi.fn(async (method: string) => {
      if (method === "tracker.create" && ++tries === 1)
        throw new TrackerError("FileProblem", "it can't be changed");
      return { snapshot: excel(), folderMoveFailed: false };
    });
    const files = fakeFiles({ save: vi.fn(async () => FILE) });
    setup({ rpc, files });
    await click("Create a new tracker");
    await click("Choose where to save");
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Can't use the tracker file: it can't be changed.",
    );
    await click("Try again");
    await heading("Show your tracker on job sites");
    expect(files.save).toHaveBeenCalledTimes(1);
  });

  it("finishing a switch from Google Sheets signs out of Google", async () => {
    const files = fakeFiles({ save: vi.fn(async () => FILE) });
    const { signOut } = setup({ files, extra: { current: snap() } });
    await click("Create a new tracker");
    expect(signOut).not.toHaveBeenCalled();
    await click("Choose where to save");
    await heading("Show your tracker on job sites");
    expect(signOut).toHaveBeenCalledTimes(1);
  });
});

describe("an existing Excel file", () => {
  const opened = (rpc: ReturnType<typeof vi.fn>) =>
    rpc.mock.calls.filter((c) => c[0] === "tracker.open");
  const open = vi.fn(async () => FILE);

  it("opens at once when it is a tracker", async () => {
    const { rpc } = setup({ files: fakeFiles({ open }) });
    await click("Open an existing tracker");
    await heading("Show your tracker on job sites");
    expect(rpc).toHaveBeenCalledWith("tracker.inspect", {
      type: "excel-file",
      fileId: "id-1",
    });
    expect(opened(rpc)).toEqual([
      ["tracker.open", { type: "excel-file", ...FILE }],
    ]);
  });

  it("closing the dialog changes nothing", async () => {
    const { rpc } = setup();
    await click("Open an existing tracker");
    await heading(/Start a new tracker/);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("is previewed first when it isn't; permission is asked on Use this file", async () => {
    const files = fakeFiles({ open });
    const rpc = worker(() => ({
      ...TRACKER_PREVIEW,
      isTracker: false,
      missingColumns: ["Company"],
    }));
    setup({ files, rpc });
    await click("Open an existing tracker");
    await heading("Use “Jobs.xlsx” as your tracker?");
    expect(files.ask).not.toHaveBeenCalled();
    expect(opened(rpc)).toEqual([]);
    await click("Use this file");
    await heading("Show your tracker on job sites");
    expect(files.ask).toHaveBeenCalledWith("id-1");
    expect(opened(rpc)).toHaveLength(1);
  });

  it("without permission offers Try again and Pick another", async () => {
    const ask = vi.fn(async () => true).mockResolvedValueOnce(false);
    const { rpc } = setup({ files: fakeFiles({ open, ask }) });
    await click("Open an existing tracker");
    expect((await screen.findByRole("alert")).textContent?.trim()).toBe(
      `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    );
    expect(screen.getByRole("button", { name: "Pick another" })).toBeTruthy();
    expect(opened(rpc)).toEqual([]);
    await click("Try again");
    await heading("Show your tracker on job sites");
    expect(opened(rpc)).toHaveLength(1);
  });

  it("asks before the preview when Chrome withholds even reading", async () => {
    let may = false;
    const rpc = worker(() => {
      if (!may) throw new TrackerError("FileAccess", "x");
      return TRACKER_PREVIEW;
    });
    const ask = vi
      .fn(async () => (may = true))
      .mockImplementationOnce(async () => false);
    setup({ rpc, files: fakeFiles({ open, ask }) });
    await click("Open an existing tracker");
    await heading("Access needed");
    await click("Try again");
    await heading("Show your tracker on job sites");
    expect(opened(rpc)).toHaveLength(1);
  });

  it("a refused file shows its message; Pick another opens the dialog again", async () => {
    let refuse = true;
    const rpc = worker(() => {
      if (refuse)
        throw new TrackerError("FileRefused", "“Jobs.xlsx” has a password.");
      return TRACKER_PREVIEW;
    });
    const files = fakeFiles({ open: vi.fn(async () => FILE) });
    setup({ files, rpc });
    await click("Open an existing tracker");
    expect((await screen.findByRole("alert")).textContent?.trim()).toBe(
      "“Jobs.xlsx” has a password.",
    );
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(files.ask).not.toHaveBeenCalled();
    refuse = false;
    await click("Pick another");
    await heading("Show your tracker on job sites");
    expect(files.open).toHaveBeenCalledTimes(2);
  });
});

const neverOpened = () =>
  excel({
    readOnly: true,
    stale: true,
    loadedAt: null,
    error: { code: "FileUnknown", message: "x" },
  });

it("a computer that never opened the file, in a browser that can't open files, starts at the choice", async () => {
  mount({
    storage: null,
    files: fakeFiles({ supported: () => false }),
    extra: { current: neverOpened() },
  });
  await heading("Where should your tracker live?");
  expect(
    screen.getByText(/This browser doesn't let .* open files/),
  ).toBeTruthy();
});

it("a computer that never opened the file starts at Create or open, with its name", async () => {
  mount({ storage: null, extra: { current: neverOpened() } });
  await heading(/Start a new tracker/);
  expect(
    screen.getByText(
      "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
    ),
  ).toBeTruthy();
  await click("Back");
  await heading("Where should your tracker live?");
});
