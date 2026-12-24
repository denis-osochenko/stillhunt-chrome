// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import { FakeFileHandle } from "@@/test/fakes/excel/handle";
import { fakeFileServices } from "@@/test/helpers/file-services";
import {
  click,
  created,
  defaultTitle,
  setup,
  snap,
  TRACKER_PREVIEW,
} from "@@/test/helpers/onboarding";
import { until } from "@@/test/helpers/until";

afterEach(() => {
  document.title = "";
});

const handle = (name = "Jobs.xlsx") => new FakeFileHandle(name).asHandle();
const excelSnap = (name = "Jobs.xlsx") =>
  snap({ backend: "excel", source: { name, id: "x1" } });

const excelRpc = (preview: object = TRACKER_PREVIEW) =>
  vi.fn(async (...[method]: unknown[]) =>
    method === "tracker.create"
      ? { ...created(), snapshot: excelSnap() }
      : method === "tracker.inspect"
        ? { ...preview }
        : excelSnap(),
  );

function excel(over: Parameters<typeof setup>[0] = {}) {
  return setup({ rpc: excelRpc(), storage: "Excel file", ...over });
}

const heading = () => screen.findByRole("heading", { level: 2 });
const headed = (name: string) => screen.findByRole("heading", { name });
const button = (name: string | RegExp) =>
  screen.queryByRole("button", { name });
const params = (rpc: ReturnType<typeof vi.fn>, method: string) =>
  rpc.mock.calls.filter((c) => c[0] === method).map((c) => c[1]);

describe("set-up: where the tracker lives", () => {
  it("offers Excel first, with the tag, and asks Google nothing", async () => {
    const { getToken } = setup({ storage: null });
    expect((await heading()).textContent).toBe(
      "Where should your tracker live?",
    );
    const cards = [...document.querySelectorAll("button.choice")];
    expect(cards).toHaveLength(2);
    const excelCard = screen.getByRole("button", { name: "Excel file" });
    expect(cards[0]).toBe(excelCard);
    const about = (b: Element) =>
      (b.getAttribute("aria-describedby") ?? "")
        .split(" ")
        .map((i) => document.getElementById(i)?.textContent?.trim())
        .join(" ")
        .replace(/\s+/g, " ");
    expect(about(excelCard)).toBe(
      "Recommended A file on your computer. Changes save almost instantly, with no limits and no Google sign-in. Backup and sync are up to you: keep it in a folder your cloud storage syncs, such as Google Drive, OneDrive or Dropbox.",
    );
    expect(about(screen.getByRole("button", { name: "Google Sheets" }))).toBe(
      "A sheet in your Google Drive. Nothing to install, and it opens on any device. Changes take a moment, and Google limits how many you can make per minute. Needs a Google sign-in.",
    );
    expect(screen.getByText("You can switch later in Settings.")).toBeTruthy();
    expect(screen.getByText(/Step 1 of 3/)).toBeTruthy();
    expect(screen.queryByText(/current tracker stays/)).toBeNull();
    expect(screen.queryByText(/every computer/)).toBeNull();
    expect(getToken).not.toHaveBeenCalled();
  });

  it("without file dialogs, disables Excel and recommends Google", async () => {
    setup({
      storage: null,
      files: fakeFileServices({ available: () => false }),
    });
    const card = await screen.findByRole("button", { name: "Excel file" });
    expect(card).toHaveProperty("disabled", true);
    expect(card.textContent?.replace(/\s+/g, " ")).toContain(
      `This browser doesn't let ${PRODUCT_NAME} open files. Use Google Sheets, or Google Chrome.`,
    );
    expect(card.textContent).not.toContain("Recommended");
    expect(
      screen.getByRole("button", { name: "Google Sheets" }).textContent,
    ).toContain("Recommended");
  });

  it("says what a switch keeps when a tracker is connected", async () => {
    const onCancel = vi.fn();
    setup({ storage: null, extra: { current: snap(), onCancel } });
    await heading();
    expect(screen.getByText(/current tracker stays/).textContent).toMatch(
      /open a copy\s+of it as an existing tracker\./,
    );
    expect(
      screen.getByText("How to move a Google Sheet to Excel").tagName,
    ).toBe("SUMMARY");
    expect(screen.getByText(/In Google Sheets choose File/)).toBeTruthy();
    expect(screen.getByText(/every computer/)).toBeTruthy();
    await click("Cancel");
    expect(onCancel).toHaveBeenCalled();
  });

  it("goes back from either storage's first step", async () => {
    const { getToken } = excel();
    await click("Back");
    await headed("Where should your tracker live?");
    await click("Google Sheets");
    await headed("Connect your Google account");
    expect(getToken).toHaveBeenCalledWith(false);
    await click("Back");
    await headed("Where should your tracker live?");
  });

  it("starts at Create or open for a file this computer never opened", async () => {
    const current = snap({
      backend: "excel",
      source: { name: "Jobs.xlsx", id: "x1" },
      error: { code: "FileNotHere", message: "not here" },
    });
    const { getToken } = setup({ storage: null, extra: { current } });
    expect(
      await screen.findByText(
        "Your tracker is the Excel file “Jobs.xlsx”. Open it on this computer.",
      ),
    ).toBeTruthy();
    expect(button("Open an existing tracker")).not.toBeNull();
    expect(getToken).not.toHaveBeenCalled();
  });
});

describe("set-up: a new Excel tracker", () => {
  it("shows Create or open with its warning and no account link", async () => {
    excel();
    await headed("Start a new tracker or use one you already have?");
    expect(
      screen.getByText(
        "A new Excel file, set up and ready. Name and place come next.",
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("Pick an Excel file you already use."),
    ).toBeTruthy();
    expect(
      document.querySelector("strong")?.textContent?.replace(/\s+/g, " "),
    ).toBe(
      `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
    );
    expect(screen.queryByText(/Wrong Google account/)).toBeNull();
    expect(screen.getByText(/Step 2 of 3/)).toBeTruthy();
  });

  it("asks for the mode and the name, saves, and ends with the notes", async () => {
    const files = fakeFileServices({ pickNew: vi.fn(async () => handle()) });
    const rpc = excelRpc();
    const { getToken } = excel({ files, rpc, extra: { onFinished: vi.fn() } });
    await click("Create a new tracker");
    expect((await heading()).textContent).toBe("New tracker");
    expect(screen.getByLabelText(/Status history/)).toHaveProperty(
      "checked",
      true,
    );
    const name = screen.getByLabelText("File name") as HTMLInputElement;
    expect(name.value).toBe(defaultTitle);
    expect(screen.getByText("Tip: save it in a synced folder")).toBeTruthy();
    expect(screen.getByText(/saving over/).textContent).toMatch(
      /Already have a tracker file\?/,
    );
    await fireEvent.click(screen.getByLabelText(/One status per job/));
    await fireEvent.input(name, { target: { value: " a/b:c " } });
    await click("Choose where to save");
    expect(files.pickNew).toHaveBeenCalledWith("a b c.xlsx");
    await click("Continue");
    await screen.findByText("All set");
    const [sent] = params(rpc, "tracker.create") as { fileId: string }[];
    expect(sent).toEqual({
      type: "excel",
      statusMode: "single",
      fileId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    });
    expect(await files.handles.get(sent?.fileId ?? "")).toBeTruthy();
    expect(screen.getByText("Jobs.xlsx")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("Good to know")).toBeTruthy();
    expect(button("Open board")).not.toBeNull();
    expect(getToken).not.toHaveBeenCalled();
  });

  it("returns to the form when the save dialog is closed", async () => {
    const rpc = excelRpc();
    const { files } = excel({ rpc });
    await click("Create a new tracker");
    await click("Choose where to save");
    await until(() => expect(files.pickNew).toHaveBeenCalled());
    await headed("New tracker");
    expect(rpc).not.toHaveBeenCalledWith("tracker.create", expect.anything());
  });

  it("asks before dropping queued writes, then creates with the same file", async () => {
    let refused = false;
    const rpc = vi.fn(async (...[method]: unknown[]) => {
      if (method === "tracker.load") return snap({ pendingWrites: 2 });
      if (!refused) {
        refused = true;
        throw new TrackerError("PendingWrites", "queued");
      }
      return { ...created(), snapshot: excelSnap() };
    });
    const files = fakeFileServices({ pickNew: vi.fn(async () => handle()) });
    excel({ rpc, files });
    await click("Create a new tracker");
    await click("Choose where to save");
    await headed("Discard 2 pending writes?");
    await click("Keep them");
    await headed("New tracker");
    refused = false;
    await click("Choose where to save");
    await click("Discard and continue");
    await click("Continue");
    const sent = params(rpc, "tracker.create") as object[];
    expect(sent.at(-1)).toEqual({ ...sent.at(-2), discardPending: true });
  });
});

describe("set-up: an existing Excel file", () => {
  const opening = (ask = vi.fn(async () => true)) =>
    fakeFileServices({ pickExisting: vi.fn(async () => handle()), ask });

  it("opens a tracker at once", async () => {
    const rpc = excelRpc();
    excel({ rpc, files: opening() });
    await click("Open an existing tracker");
    await headed("Show your tracker on job sites");
    const [inspect] = params(rpc, "tracker.inspect") as { fileId: string }[];
    expect(inspect).toEqual({ type: "excel", fileId: expect.any(String) });
    expect(params(rpc, "tracker.open")).toEqual([
      { type: "excel", fileId: inspect?.fileId, name: "Jobs.xlsx" },
    ]);
  });

  it("previews any other file and writes nothing before Use this file", async () => {
    const rpc = excelRpc({
      ...TRACKER_PREVIEW,
      isTracker: false,
      missingColumns: ["Company"],
    });
    excel({ rpc, files: opening() });
    await click("Open an existing tracker");
    await headed("Use “Jobs.xlsx” as your tracker?");
    expect(params(rpc, "tracker.open")).toEqual([]);
    await click("Use this file");
    await until(() => expect(params(rpc, "tracker.open")).toHaveLength(1));
  });

  it("stays on the choice when the dialog is closed", async () => {
    const rpc = excelRpc();
    const { files } = excel({ rpc });
    await click("Open an existing tracker");
    await until(() => expect(files.pickExisting).toHaveBeenCalled());
    expect(button("Open an existing tracker")).not.toBeNull();
    expect(rpc).not.toHaveBeenCalled();
  });

  it("offers Try again and Pick another when access is refused", async () => {
    const ask = vi.fn(async () => false);
    const rpc = excelRpc();
    const files = opening(ask);
    excel({ rpc, files });
    await click("Open an existing tracker");
    expect((await screen.findByRole("alert")).textContent?.trim()).toBe(
      `${PRODUCT_NAME} needs to change this file to keep your tracker.`,
    );
    expect(rpc).not.toHaveBeenCalled();
    await click("Pick another");
    await until(() => expect(files.pickExisting).toHaveBeenCalledTimes(2));
    ask.mockResolvedValue(true);
    await click("Try again");
    await headed("Show your tracker on job sites");
    expect(files.pickExisting).toHaveBeenCalledTimes(2);
  });

  it("shows why a file is refused, with Pick another", async () => {
    const message = `“Jobs.xlsx” has a password, so ${PRODUCT_NAME} can't read it.`;
    const rpc = vi.fn(async () => {
      throw new TrackerError("FileProblem", message);
    });
    const files = opening();
    excel({ rpc, files });
    await click("Open an existing tracker");
    expect((await screen.findByRole("alert")).textContent).toBe(message);
    expect(button("Try again")).toBeNull();
    await click("Pick another");
    await until(() => expect(files.pickExisting).toHaveBeenCalledTimes(2));
  });

  it("asks again when the permission was withdrawn before reading", async () => {
    const rpc = vi.fn(async () => {
      throw new TrackerError("FileAccess", "no access");
    });
    excel({ rpc, files: opening() });
    await click("Open an existing tracker");
    await headed("Allow access to “Jobs.xlsx”");
    await click("Back");
    await headed("Start a new tracker or use one you already have?");
  });
});
