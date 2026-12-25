// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MAX_NAME_LENGTH, PRODUCT_NAME } from "@/config";
import { TrackerError } from "@/errors";
import type { FileServices, PickedLocalFile } from "@/platform/local-file";
import { FILE_NOTES } from "@/ui/shared/tracker-words";
import {
  click,
  created,
  defaultTitle,
  setup,
  type Setup,
  skipSites,
  snap,
  TRACKER_PREVIEW,
} from "@@/test/helpers/onboarding";
import { fakeFileServices } from "@@/test/helpers/services";

afterEach(() => {
  document.title = "";
});

const FILE: PickedLocalFile = { id: "f1", name: "Jobs.xlsx" };
const excelSnap = () =>
  snap({ backend: "excel", source: { id: FILE.id, name: FILE.name } });

type Rpc = Record<string, (params: unknown) => unknown>;
const fakeRpc = (over: Rpc = {}) =>
  vi.fn(async (method: string, params?: unknown) => {
    const own = over[method];
    if (own) return own(params);
    if (method === "tracker.create")
      return { ...created(), snapshot: excelSnap() };
    if (method === "tracker.inspect") return { ...TRACKER_PREVIEW };
    return excelSnap();
  });

const picking = (over: Partial<FileServices> = {}) =>
  fakeFileServices({
    pickNew: vi.fn(async () => FILE),
    pickExisting: vi.fn(async () => FILE),
    ...over,
  });

/** Set-up on Excel's Create or open step. */
async function start(over: Setup = {}) {
  const s = setup({
    stay: true,
    rpc: fakeRpc(),
    files: picking(),
    ...over,
  });
  await click("Excel file");
  await screen.findByRole("button", { name: /Create a new tracker/ });
  return s;
}

const toForm = async (over: Setup = {}) => {
  const s = await start(over);
  await click(/Create a new tracker/);
  await screen.findByRole("heading", { name: "New tracker" });
  return s;
};
const openExisting = () => click(/Open an existing tracker/);
const button = (name: string) =>
  screen.getByRole("button", { name }) as HTMLButtonElement;
const nameField = () =>
  screen.getByRole("textbox", { name: "File name" }) as HTMLInputElement;
const type = (value: string) =>
  fireEvent.input(nameField(), { target: { value } });
const calls = (rpc: ReturnType<typeof vi.fn>, method: string) =>
  rpc.mock.calls.filter((c) => c[0] === method).map((c) => c[1]);
const alertText = async () =>
  (await screen.findByRole("alert")).textContent?.trim();
const order = (fn: unknown) =>
  (fn as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0] ?? Infinity;
const ACCESS = `${PRODUCT_NAME} needs to change this file to keep your tracker.`;

describe("Onboarding Excel: create or open", () => {
  it("shows the texts of PRD §4.2 and nothing of Google", async () => {
    const { getToken } = await start();
    const text = document.body.textContent?.replace(/\s+/g, " ");
    expect(text).toContain(
      "A new Excel file, set up and ready. Name and place come next.",
    );
    expect(text).toContain("Pick an Excel file you already use.");
    expect(text).toContain(
      `Don't edit this file in Excel while you use ${PRODUCT_NAME}. Changes made in both at the same time can be lost.`,
    );
    expect(text).not.toContain("Wrong Google account?");
    expect(text).toContain("Step 2 of 3");
    expect(getToken).not.toHaveBeenCalled();
  });
});

describe("Onboarding Excel: new file", () => {
  it("has the form of PRD §4.3 with a default name", async () => {
    await toForm();
    expect(nameField().value).toBe(defaultTitle);
    expect(screen.getAllByRole("radio")).toHaveLength(2);
    expect(screen.getByText("Tip: save it in a synced folder")).toBeTruthy();
    const text = document.body.textContent?.replace(/\s+/g, " ");
    expect(text).toContain(
      "Already have a tracker file? Go Back and open it; saving over it erases it.",
    );
    await click("Back");
    await screen.findByRole("button", { name: /Create a new tracker/ });
  });

  it.each([
    ["My jobs", "My jobs.xlsx"],
    ["  My jobs.XLSX ", "My jobs.xlsx"],
  ])("proposes %j to the save dialog as %j", async (typed, proposed) => {
    const { files } = await toForm();
    await type(typed);
    await click("Choose where to save");
    expect(files.pickNew).toHaveBeenCalledWith(proposed);
  });

  it.each(["", "   ", ".xlsx"])("cannot save the name %j", async (typed) => {
    await toForm();
    await type(typed);
    expect(button("Choose where to save").disabled).toBe(true);
  });

  it("opens the dialog within the click, before anything else", async () => {
    const { files, rpc } = await toForm();
    button("Choose where to save").click();
    expect(files.pickNew).toHaveBeenCalledTimes(1);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("stays on the form as typed when the dialog is closed", async () => {
    const { rpc } = await toForm({
      files: picking({ pickNew: vi.fn(async () => null) }),
    });
    await type("Mine");
    await fireEvent.click(screen.getByRole("radio", { name: /One status/ }));
    await click("Choose where to save");
    expect(nameField().value).toBe("Mine");
    expect(
      (screen.getByRole("radio", { name: /One status/ }) as HTMLInputElement)
        .checked,
    ).toBe(true);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("creates a tracker named like the picked file and finishes without Google", async () => {
    const onFinished = vi.fn();
    const { rpc, getToken, signOut } = await toForm({ extra: { onFinished } });
    await fireEvent.click(screen.getByRole("radio", { name: /One status/ }));
    await click("Choose where to save");
    await screen.findByRole("button", { name: "Continue" });
    expect(calls(rpc, "tracker.create")).toEqual([
      {
        type: "excel",
        statusMode: "single",
        title: FILE.name,
        fileId: FILE.id,
      },
    ]);
    await skipSites();
    expect(document.body.textContent).toContain(`Tracker: ${FILE.name}`);
    expect(screen.getByRole("heading", { name: "Good to know" })).toBeTruthy();
    for (const note of FILE_NOTES) expect(screen.getByText(note)).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    await click("Open board");
    expect(onFinished).toHaveBeenCalled();
    expect(getToken).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
  });

  it("cuts a title longer than the worker takes", async () => {
    const name = `${"a".repeat(MAX_NAME_LENGTH)}.xlsx`;
    const { rpc } = await toForm({
      files: picking({ pickNew: vi.fn(async () => ({ id: "f1", name })) }),
    });
    await click("Choose where to save");
    await screen.findByRole("button", { name: "Continue" });
    expect(calls(rpc, "tracker.create")[0]).toMatchObject({
      title: "a".repeat(MAX_NAME_LENGTH),
    });
  });

  it("shows a failed create, retries the same file, and Back keeps the form", async () => {
    let fails = 2;
    const rpc = fakeRpc({
      "tracker.create": () => {
        if (fails-- > 0)
          throw new TrackerError("FileProblem", "it can't be changed");
        return created();
      },
    });
    const { files } = await toForm({ rpc });
    await type("Mine");
    await click("Choose where to save");
    expect(await alertText()).toBe("it can't be changed");
    await click("Try again");
    expect(await alertText()).toBe("it can't be changed");
    await click("Back");
    expect(nameField().value).toBe("Mine");
    expect(files.pickNew).toHaveBeenCalledTimes(1);
    expect(calls(rpc, "tracker.create")).toHaveLength(2);
  });

  it("shows a failing save dialog and opens it again on Try again", async () => {
    const pickNew = vi
      .fn<FileServices["pickNew"]>()
      .mockRejectedValueOnce(new Error("no dialog"))
      .mockResolvedValueOnce(null);
    await toForm({ files: picking({ pickNew }) });
    await click("Choose where to save");
    await screen.findByRole("alert");
    await click("Try again");
    await screen.findByRole("heading", { name: "New tracker" });
    expect(pickNew).toHaveBeenCalledTimes(2);
  });

  it("asks before dropping queued writes, then creates in the same file", async () => {
    const rpc = fakeRpc({
      "tracker.create": (p) => {
        if (!(p as { discardPending?: boolean }).discardPending)
          throw new TrackerError("PendingWrites", "pending");
        return created();
      },
      "tracker.load": () => snap({ pendingWrites: 2 }),
    });
    const { files } = await toForm({ rpc });
    await click("Choose where to save");
    await click("Discard and continue");
    await screen.findByRole("button", { name: "Continue" });
    expect(files.pickNew).toHaveBeenCalledTimes(1);
    expect(calls(rpc, "tracker.create")[1]).toMatchObject({
      fileId: FILE.id,
      discardPending: true,
    });
  });
});

describe("Onboarding Excel: open", () => {
  it("opens a tracker: picks, inspects, asks for access, opens", async () => {
    const { files, rpc, getToken } = await start();
    await openExisting();
    await screen.findByRole("button", { name: "Continue" });
    expect(files.adopt).not.toHaveBeenCalled();
    expect(calls(rpc, "tracker.inspect")).toEqual([
      { type: "excel", fileId: FILE.id },
    ]);
    expect(files.requestAccess).toHaveBeenCalledWith(FILE.id);
    expect(calls(rpc, "tracker.open")).toEqual([
      { type: "excel", fileId: FILE.id, name: FILE.name },
    ]);
    expect(order(files.pickExisting)).toBeLessThan(order(rpc));
    expect(order(rpc)).toBeLessThan(order(files.requestAccess));
    expect(getToken).not.toHaveBeenCalled();
  });

  it("opens the dialog within the click", async () => {
    const { files } = await start();
    screen.getByRole("button", { name: /Open an existing tracker/ }).click();
    expect(files.pickExisting).toHaveBeenCalledTimes(1);
  });

  it("returns to the choice when the dialog is closed", async () => {
    const { rpc } = await start({
      files: picking({ pickExisting: vi.fn(async () => null) }),
    });
    await openExisting();
    await screen.findByRole("button", { name: /Create a new tracker/ });
    expect(rpc).not.toHaveBeenCalled();
  });

  const preview = () =>
    fakeRpc({
      "tracker.inspect": () => ({
        ...TRACKER_PREVIEW,
        isTracker: false,
        missingColumns: ["Status"],
        dataRows: 3,
      }),
    });

  it("previews another file and writes nothing before Use this file", async () => {
    const { files, rpc } = await start({ rpc: preview() });
    await openExisting();
    await screen.findByRole("heading", {
      name: `Use “${FILE.name}” as your tracker?`,
    });
    expect(document.body.textContent).toContain("the columns Status");
    expect(document.body.textContent).not.toContain("spreadsheet");
    expect(files.requestAccess).not.toHaveBeenCalled();
    expect(calls(rpc, "tracker.open")).toEqual([]);
    button("Use this file").click();
    expect(files.requestAccess).toHaveBeenCalledWith(FILE.id);
    await screen.findByRole("button", { name: "Continue" });
    expect(calls(rpc, "tracker.open")).toHaveLength(1);
  });

  it("goes back to the choice from the preview with Pick another", async () => {
    await start({ rpc: preview() });
    await openExisting();
    await click("Pick another");
    await screen.findByRole("button", { name: /Create a new tracker/ });
  });

  it("asks again after a refusal, on Try again", async () => {
    const requestAccess = vi
      .fn<FileServices["requestAccess"]>()
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(false)
      .mockResolvedValueOnce(true);
    const { rpc } = await start({ files: picking({ requestAccess }) });
    await openExisting();
    expect(await alertText()).toBe(ACCESS);
    await click("Try again");
    expect(await alertText()).toBe(ACCESS);
    expect(calls(rpc, "tracker.open")).toEqual([]);
    button("Try again").click();
    expect(requestAccess).toHaveBeenCalledTimes(3);
    await screen.findByRole("button", { name: "Continue" });
  });

  it("opens the dialog again from a refused access", async () => {
    const { files } = await start({
      files: picking({ requestAccess: vi.fn(async () => false) }),
    });
    await openExisting();
    await screen.findByRole("alert");
    button("Pick another").click();
    expect(files.pickExisting).toHaveBeenCalledTimes(2);
  });

  it.each(["FileProblem", "AccessNeeded", "FileNotHere"] as const)(
    "refuses a file whose inspect fails with %s",
    async (code) => {
      const message = `“${FILE.name}” has a password, so ${PRODUCT_NAME} can't read it.`;
      const rpc = fakeRpc({
        "tracker.inspect": () => {
          throw new TrackerError(code, message);
        },
      });
      const { files } = await start({ rpc });
      await openExisting();
      expect(await alertText()).toBe(message);
      expect(files.requestAccess).not.toHaveBeenCalled();
      button("Pick another").click();
      expect(files.pickExisting).toHaveBeenCalledTimes(2);
      await screen.findByRole("alert");
      await click("Back");
      await screen.findByRole("button", { name: /Create a new tracker/ });
    },
  );

  it.each(["tracker.inspect", "tracker.open"])(
    "offers Try again and Back when %s fails otherwise",
    async (method) => {
      const rpc = fakeRpc({
        [method]: () => {
          throw new Error("worker gone");
        },
      });
      await start({ rpc });
      await openExisting();
      await screen.findByRole("button", { name: "Try again" });
      await click("Try again");
      await screen.findByRole("button", { name: "Try again" });
      expect(calls(rpc, method)).toHaveLength(2);
      await click("Back");
      await screen.findByRole("button", { name: /Create a new tracker/ });
    },
  );

  it("shows a failing open dialog", async () => {
    const pickExisting = vi.fn(async () => {
      throw new Error("no dialog");
    });
    await start({ files: picking({ pickExisting }) });
    await openExisting();
    await screen.findByRole("alert");
    await click("Back");
    await screen.findByRole("button", { name: /Create a new tracker/ });
  });
});

describe("Onboarding Excel: a file this computer never opened", () => {
  const current = () => ({
    ...excelSnap(),
    error: { code: "FileNotHere" as const, message: "not here" },
  });
  const LINE = `Your tracker is the Excel file “${FILE.name}”. Open it on this computer.`;

  it("starts at Create or open with the line, and Back reaches the choice", async () => {
    const { getToken } = setup({ stay: true, extra: { current: current() } });
    await screen.findByRole("button", { name: /Open an existing tracker/ });
    expect(document.body.textContent?.replace(/\s+/g, " ")).toContain(LINE);
    expect(
      screen.getByText(
        "A new tracker or another file changes the tracker on every computer that uses this Chrome profile.",
      ),
    ).toBeTruthy();
    await click("Back");
    await screen.findByRole("heading", {
      name: "Where should your tracker live?",
    });
    expect(screen.queryByText(/Your current tracker stays/)).toBeNull();
    expect(getToken).not.toHaveBeenCalled();
  });

  it("says on the new file's form too that every computer changes", async () => {
    setup({ stay: true, files: picking(), extra: { current: current() } });
    await click(/Create a new tracker/);
    expect(
      await screen.findByText(
        "This changes the tracker on every computer that uses this Chrome profile.",
      ),
    ).toBeTruthy();
  });

  const pickedAs = (name: string, over: Partial<FileServices> = {}) =>
    picking({
      pickExisting: vi.fn(async () => ({ id: "new", name })),
      ...over,
    });
  const opened = (rpc: ReturnType<typeof vi.fn>) =>
    calls(rpc, "tracker.open").map((p) => (p as { fileId: string }).fileId);

  it("takes over the profile's id once a file of that name is open", async () => {
    const files = pickedAs(FILE.name);
    const rpc = fakeRpc();
    setup({ stay: true, rpc, files, extra: { current: current() } });
    await openExisting();
    await screen.findByRole("button", { name: "Continue" });
    expect(files.adopt).toHaveBeenCalledExactlyOnceWith("new", FILE.id);
    expect(order(files.requestAccess)).toBeLessThan(order(files.adopt));
    expect(opened(rpc)).toEqual([FILE.id]);
  });

  it("keeps the new id for a file of another name", async () => {
    const files = pickedAs("Other.xlsx");
    const rpc = fakeRpc();
    setup({ stay: true, rpc, files, extra: { current: current() } });
    await openExisting();
    await screen.findByRole("button", { name: "Continue" });
    expect(files.adopt).not.toHaveBeenCalled();
    expect(opened(rpc)).toEqual(["new"]);
  });

  it.each([
    [
      "that cannot be read",
      {},
      {
        "tracker.inspect": () => {
          throw new TrackerError("FileProblem", "Can't use it.");
        },
      },
    ],
    [
      "whose access was refused",
      { requestAccess: vi.fn(async () => false) },
      {},
    ],
  ] as [string, Partial<FileServices>, Rpc][])(
    "a file %s does not stand for the profile's tracker",
    async (_, over, rpc) => {
      const files = pickedAs(FILE.name, over);
      setup({
        stay: true,
        rpc: fakeRpc(rpc),
        files,
        extra: { current: current() },
      });
      await openExisting();
      await screen.findByRole("alert");
      expect(files.adopt).not.toHaveBeenCalled();
    },
  );

  it("does not take over the id when switching from a connected Excel tracker", async () => {
    const files = pickedAs(FILE.name);
    const rpc = fakeRpc();
    await start({ files, rpc, extra: { current: excelSnap() } });
    await openExisting();
    await screen.findByRole("button", { name: "Continue" });
    expect(files.adopt).not.toHaveBeenCalled();
    expect(opened(rpc)).toEqual(["new"]);
  });
});

describe("Onboarding Excel: switching from Google Sheets", () => {
  const extra = { current: snap() };

  it.each([
    ["create", toForm, () => click("Choose where to save")],
    ["open", start, openExisting],
  ] as const)("signs out once after %s connects", async (_, to, act) => {
    const rpc = fakeRpc();
    const { signOut } = await to({ rpc, extra });
    expect(signOut).not.toHaveBeenCalled();
    await act();
    await skipSites();
    expect(signOut).toHaveBeenCalledTimes(1);
    const connect = rpc.mock.calls.findIndex((c) =>
      ["tracker.create", "tracker.open"].includes(c[0]),
    );
    expect(rpc.mock.invocationCallOrder[connect]).toBeLessThan(order(signOut));
  });

  it("finishes set-up even if signing out fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const signOut = vi.fn(async () => {
      throw new Error("offline");
    });
    await start({ extra, signOut });
    await openExisting();
    await skipSites();
    expect(screen.getByRole("heading", { name: "All set" })).toBeTruthy();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("stays signed in when the new tracker does not connect", async () => {
    const rpc = fakeRpc({
      "tracker.open": () => {
        throw new Error("no");
      },
    });
    const { signOut } = await start({ rpc, extra });
    await openExisting();
    await screen.findByRole("button", { name: "Try again" });
    expect(signOut).not.toHaveBeenCalled();
  });

  it("does not sign out when the old tracker was an Excel file", async () => {
    const { signOut } = await start({ extra: { current: excelSnap() } });
    await openExisting();
    await skipSites();
    expect(signOut).not.toHaveBeenCalled();
  });
});
