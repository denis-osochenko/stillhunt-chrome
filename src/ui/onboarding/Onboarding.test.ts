// @vitest-environment happy-dom
import { fireEvent, render, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TrackerError } from "../../errors";
import { MAX_NAME_LENGTH, PRODUCT_NAME } from "../../config";
import type { TrackerSnapshot } from "../../service/snapshot";
import { trackerTitle } from "../../tracker/title";
import { SERVICES_KEY } from "../services";
import Onboarding from "./Onboarding.svelte";

const PICKER_COPY =
  "The file picker didn't load. Check your connection and try again.";
const EXPIRED_COPY = "Your Google sign-in has expired. Sign in again.";
const defaultTitle = trackerTitle(new Date());

function snap(over: Partial<TrackerSnapshot> = {}): TrackerSnapshot {
  return {
    backend: "google-sheets",
    source: { name: "Job tracker", id: "sheet123" },
    schema: null,
    rows: [],
    unknownLabels: [],
    loadedAt: 1,
    stale: false,
    pendingWrites: 0,
    readOnly: false,
    ...over,
  };
}

/** Signed out until the interactive call succeeds; then the silent call returns its token. */
function signedOut(interactive: () => unknown) {
  let token: unknown = null;
  return vi.fn(async (i: boolean) => {
    if (i) return (token = await interactive());
    if (token === null) throw new TrackerError("AuthExpired", "Signed out");
    return token;
  });
}

afterEach(() => {
  document.title = "";
});

type Setup = {
  rpc?: ReturnType<typeof vi.fn>;
  getToken?: ReturnType<typeof vi.fn>;
  spreadsheet?: ReturnType<typeof vi.fn>;
  folder?: ReturnType<typeof vi.fn>;
  signOut?: ReturnType<typeof vi.fn>;
  extra?: Record<string, unknown>;
};

const TRACKER_PREVIEW = {
  tab: "Tracker",
  isTracker: true,
  missingColumns: [],
  missingTabs: [],
  dataRows: 0,
  canEdit: true,
};

const created = () => ({ snapshot: snap(), folderMoveFailed: false });

function setup(over: Setup = {}) {
  const rpc =
    over.rpc ??
    vi.fn(async (method: string) =>
      method === "tracker.create"
        ? created()
        : method === "tracker.inspect"
          ? { ...TRACKER_PREVIEW }
          : snap(),
    );
  // Signed out by default: the silent check rejects, the interactive call succeeds.
  const getToken = over.getToken ?? signedOut(() => "tok");
  const spreadsheet = over.spreadsheet ?? vi.fn();
  const folder = over.folder ?? vi.fn();
  const signOut = over.signOut ?? vi.fn(async () => {});
  const services = {
    rpc,
    auth: { getToken, signOut },
    pick: { spreadsheet, folder },
    snapshots: { read: vi.fn(), subscribe: vi.fn() },
  };
  const { unmount } = render(Onboarding, {
    props: { ...over.extra },
    context: new Map([[SERVICES_KEY, services]]),
  } as never);
  return { rpc, getToken, spreadsheet, folder, signOut, unmount };
}

const click = async (name: RegExp | string) =>
  fireEvent.click(await screen.findByRole("button", { name }));

describe("Onboarding", () => {
  describe("when already signed in", () => {
    const signedIn = () => vi.fn(async () => "cached");

    it("shows a status while the silent check is pending", () => {
      setup({ getToken: vi.fn(() => new Promise<string>(() => {})) });
      expect(screen.getByRole("status").textContent).toBe("Checking sign-in…");
      expect(screen.queryByRole("button")).toBeNull();
    });

    it("skips the sign-in step without a rpc auth.changed", async () => {
      const getToken = signedIn();
      const { rpc } = setup({ getToken });
      expect(
        await screen.findByText(
          "Start a new tracker or use one you already have?",
        ),
      ).toBeTruthy();
      expect(getToken).toHaveBeenCalledWith(false);
      expect(getToken).toHaveBeenCalledTimes(1);
      expect(screen.queryByRole("button", { name: /Sign in/ })).toBeNull();
      expect(rpc).not.toHaveBeenCalledWith("auth.changed", expect.anything());
    });

    it("shows the sign-in step when the silent check fails", async () => {
      setup({
        getToken: vi.fn(async () => {
          throw new Error("boom");
        }),
      });
      expect(
        await screen.findByRole("button", { name: /Sign in with Google/ }),
      ).toBeTruthy();
      expect(screen.queryByRole("alert")).toBeNull();
      expect(
        screen.queryByText(/Where should your job tracker live/),
      ).toBeNull();
      expect(screen.queryByText(/Excel|CSV|XLSX/i)).toBeNull();
    });

    it("offers Cancel on the choice step", async () => {
      const onCancel = vi.fn();
      setup({ getToken: signedIn(), extra: { onCancel } });
      await click(/Cancel/);
      expect(onCancel).toHaveBeenCalledTimes(1);
    });

    it("passes the cached token to the picker", async () => {
      const { spreadsheet } = setup({
        getToken: signedIn(),
        spreadsheet: vi.fn(() => new Promise(() => {})),
      });
      await click(/Open an existing tracker/);
      expect(spreadsheet).toHaveBeenCalledWith(
        expect.objectContaining({ token: "cached" }),
      );
    });
  });

  it("renders no page title (the shell owns it) and one primary action per step", async () => {
    setup();
    await screen.findByRole("button", { name: /Sign in/ });
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
    const primary = () =>
      screen
        .getAllByRole("button")
        .filter((b) => b.classList.contains("primary"));
    expect(primary().map((b) => b.textContent?.trim())).toEqual([
      "Sign in with Google",
    ]);
    await click(/Sign in/);
    // Step 2: two equal choice cards, neither filled as primary.
    expect(primary()).toEqual([]);
    expect(document.querySelectorAll("button.choice").length).toBe(2);
  });

  it("shows the progress caption and decorative segments per step, and the two promises", async () => {
    setup();
    await screen.findByRole("button", { name: /Sign in/ });
    expect(
      screen.getByText("Step 1 of 3: connect, pick a tracker, done"),
    ).toBeTruthy();
    const segs = () => document.querySelectorAll(".segment.reached").length;
    expect(
      document.querySelector(".segments")?.getAttribute("aria-hidden"),
    ).toBe("true");
    expect(segs()).toBe(1);
    expect(
      screen.getByText(
        `${PRODUCT_NAME} opens only the spreadsheets it creates or you pick.`,
      ),
    ).toBeTruthy();
    expect(
      screen.getByText("It never reads your email, contacts or other files."),
    ).toBeTruthy();
    await click(/Sign in/);
    expect(
      screen.getByText("Step 2 of 3: connect, pick a tracker, done"),
    ).toBeTruthy();
    expect(segs()).toBe(2);
  });

  it("signs in, creates with the chosen mode and shows the link", async () => {
    const { rpc, getToken } = setup();
    await click(/Sign in/);
    expect(getToken).toHaveBeenCalledWith(true);
    expect(rpc).toHaveBeenCalledWith("auth.changed", { signedIn: true });
    await click(/Create a new tracker/);
    await fireEvent.click(await screen.findByLabelText(/Status history/));
    expect(rpc).not.toHaveBeenCalledWith("tracker.create", expect.anything());
    await click(/Create tracker/);
    expect(rpc).toHaveBeenCalledWith("tracker.create", {
      type: "google-sheets",
      statusMode: "history",
      title: defaultTitle,
    });
    const link = (await screen.findByRole("link")) as HTMLAnchorElement;
    expect(link.href).toBe(
      "https://docs.google.com/spreadsheets/d/sheet123/edit",
    );
    expect(screen.getByText("Job tracker")).toBeTruthy();
  });

  describe("new tracker location and mode", () => {
    const title = trackerTitle(new Date());
    const goToMode = async () => {
      await click(/Sign in/);
      await click(/Create a new tracker/);
    };
    const createCalls = (rpc: ReturnType<typeof vi.fn>) =>
      rpc.mock.calls.filter((c) => c[0] === "tracker.create");

    it("defaults to Keep history: listed first and checked", async () => {
      setup();
      await goToMode();
      const radios = screen.getAllByRole("radio") as HTMLInputElement[];
      expect(radios[0]?.value).toBe("history");
      expect(radios[0]?.checked).toBe(true);
    });

    it("shows an example Status cell for each mode", async () => {
      setup();
      await goToMode();
      const single = (await screen.findByLabelText(/One status per job/))
        .parentElement as HTMLElement;
      const history = screen.getByLabelText(/Status history/)
        .parentElement as HTMLElement;
      expect(single.textContent).toContain("Status: Tech interview");
      expect(history.textContent).toContain(
        "Status: Applied, Recruiter screen, Tech interview",
      );
    });

    it("shows a Tracker file section with the default name and My Drive root", async () => {
      setup();
      await goToMode();
      const group = await screen.findByRole("group", { name: "Tracker file" });
      const name = screen.getByLabelText("Name") as HTMLInputElement;
      expect(group.contains(name)).toBe(true);
      expect(name.value).toBe(title);
      const where = screen.getByText("My Drive (root)");
      expect(group.contains(where)).toBe(true);
      expect(
        group.contains(screen.getByRole("button", { name: "Change" })),
      ).toBe(true);
      for (const label of ["Name", "Location"])
        expect(screen.getByText(label).classList.contains("form-label")).toBe(
          true,
        );
      expect(where.classList.contains("form-label")).toBe(false);
    });

    it("the name input is capped at the validator's name length", async () => {
      setup();
      await goToMode();
      const name = (await screen.findByLabelText("Name")) as HTMLInputElement;
      expect(name.maxLength).toBe(MAX_NAME_LENGTH);
    });

    it("Create tracker sends the edited name, trimmed", async () => {
      const { rpc } = setup();
      await goToMode();
      await fireEvent.click(screen.getByLabelText(/One status per job/));
      await fireEvent.input(await screen.findByLabelText("Name"), {
        target: { value: "  Search 2027  " },
      });
      await click(/Create tracker/);
      await screen.findByText("All set");
      expect(createCalls(rpc)[0]?.[1]).toEqual({
        type: "google-sheets",
        statusMode: "single",
        title: "Search 2027",
      });
    });

    it("a blank name disables Create tracker", async () => {
      setup();
      await goToMode();
      await fireEvent.input(await screen.findByLabelText("Name"), {
        target: { value: "   " },
      });
      const create = screen.getByRole("button", {
        name: /Create tracker/,
      }) as HTMLButtonElement;
      expect(create.disabled).toBe(true);
    });

    it("cancelling a later Change keeps the earlier folder", async () => {
      const folder = vi
        .fn()
        .mockResolvedValueOnce({ folderId: "fo1", name: "Job search" })
        .mockResolvedValueOnce(null);
      setup({ folder });
      await goToMode();
      await click(/Change/);
      await screen.findByText("Folder “Job search”");
      expect(folder).toHaveBeenCalledWith(
        expect.objectContaining({ token: "tok" }),
      );
      await click(/Change/);
      await vi.waitFor(() => expect(folder).toHaveBeenCalledTimes(2));
      expect(screen.getByText("Folder “Job search”")).toBeTruthy();
    });

    it("without a pick no folderId is sent", async () => {
      const { rpc } = setup();
      await goToMode();
      await fireEvent.click(screen.getByLabelText(/One status per job/));
      await click(/Create tracker/);
      await screen.findByText("All set");
      expect(screen.queryByRole("alert")).toBeNull();
      expect(createCalls(rpc)[0]?.[1]).toEqual({
        type: "google-sheets",
        statusMode: "single",
        title: defaultTitle,
      });
    });

    it("Try again after a failed create re-sends the same folderId", async () => {
      let creates = 0;
      const rpc = vi.fn(async (method: string) => {
        if (method === "auth.changed") return undefined;
        if (creates++ === 0) throw new TrackerError("Offline", "No connection");
        return created();
      });
      const folder = vi.fn(async () => ({
        folderId: "fo1",
        name: "Job search",
      }));
      setup({ rpc, folder });
      await goToMode();
      await click(/Change/);
      await screen.findByText("Folder “Job search”");
      await click(/Create tracker/);
      await screen.findByText(/Can't reach Google/);
      await click(/Try again/);
      await screen.findByText("All set");
      const calls = createCalls(rpc);
      expect(calls).toHaveLength(2);
      expect(calls[1]?.[1]).toEqual(calls[0]?.[1]);
      expect((calls[1]?.[1] as { folderId: string }).folderId).toBe("fo1");
    });

    it("discard retry re-sends the same folderId", async () => {
      const rpc = vi.fn(async (method: string, params?: unknown) => {
        if (method === "auth.changed") return undefined;
        if (method === "tracker.load") return snap({ pendingWrites: 1 });
        if (!(params as { discardPending?: boolean }).discardPending)
          throw new TrackerError("PendingWrites", "pending");
        return created();
      });
      const folder = vi.fn(async () => ({
        folderId: "fo1",
        name: "Job search",
      }));
      setup({ rpc, folder });
      await goToMode();
      await fireEvent.click(screen.getByLabelText(/One status per job/));
      await click(/Change/);
      await screen.findByText("Folder “Job search”");
      await click(/Create tracker/);
      await screen.findByText("Discard 1 pending writes?");
      await click(/Discard and continue/);
      await screen.findByText("All set");
      expect(rpc).toHaveBeenLastCalledWith("tracker.create", {
        type: "google-sheets",
        statusMode: "single",
        title: defaultTitle,
        folderId: "fo1",
        discardPending: true,
      });
    });

    it("shows the move note only when the folder move failed", async () => {
      for (const failed of [true, false]) {
        const rpc = vi.fn(async (method: string) =>
          method === "tracker.create"
            ? { snapshot: snap(), folderMoveFailed: failed }
            : snap(),
        );
        const folder = vi.fn(async () => ({
          folderId: "fo1",
          name: "Job search",
        }));
        const { unmount } = setup({ rpc, folder });
        await goToMode();
        await click(/Change/);
        await screen.findByText("Folder “Job search”");
        await click(/Create tracker/);
        await screen.findByText("All set");
        const note = screen.queryByText(
          "Couldn't move it to Job search; it's in My Drive.",
        );
        expect(note !== null).toBe(failed);
        unmount();
      }
    });

    it("Back returns to the new/existing choice", async () => {
      setup();
      await goToMode();
      await click(/Back/);
      expect(await screen.findByText(/Start a new tracker/)).toBeTruthy();
    });

    it("disables Change and Create tracker while the folder pick is in flight", async () => {
      setup({ folder: vi.fn(() => new Promise(() => {})) });
      await goToMode();
      await click(/Change/);
      const dis = (n: RegExp) =>
        (screen.getByRole("button", { name: n }) as HTMLButtonElement).disabled;
      expect(dis(/Change/)).toBe(true);
      expect(dis(/Create tracker/)).toBe(true);
    });

    it("a picker error shows Try again, which retries the pick; Back returns to the mode step", async () => {
      const folder = vi
        .fn()
        .mockRejectedValueOnce(new TrackerError("PickerUnavailable", "x"))
        .mockRejectedValueOnce(new TrackerError("PickerUnavailable", "x"))
        .mockResolvedValue({ folderId: "fo1", name: "Job search" });
      setup({ folder });
      await goToMode();
      await click(/Change/);
      await screen.findByText(PICKER_COPY);
      await click(/Back/);
      expect(await screen.findByText("How should statuses work?")).toBeTruthy();
      await click(/Change/);
      await screen.findByText(PICKER_COPY);
      await click(/Try again/);
      expect(await screen.findByText("Folder “Job search”")).toBeTruthy();
      expect(folder).toHaveBeenCalledTimes(3);
    });
  });

  it("shows a Conflict error that carries no `current`", async () => {
    const rpc = vi.fn(async (method: string) => {
      if (method === "auth.changed") return undefined;
      throw new TrackerError("Conflict", "Someone changed the file");
    });
    setup({
      rpc,
      spreadsheet: vi.fn(async () => ({ fileId: "f1", name: "Mine" })),
    });
    await click(/Sign in/);
    await click(/Open an existing tracker/);
    expect(await screen.findByText("Someone changed the file")).toBeTruthy();
  });

  it("confirm step names the tab, the columns, the tabs and the row count", async () => {
    const rpc = vi.fn(async (method: string) =>
      method === "tracker.inspect"
        ? {
            tab: "Budget",
            isTracker: false,
            missingColumns: ["Company", "Status"],
            missingTabs: ["Statuses", "Settings"],
            dataRows: 3,
            canEdit: true,
          }
        : snap(),
    );
    setup({
      rpc,
      spreadsheet: vi.fn(async () => ({ fileId: "f1", name: "Mine" })),
    });
    await click(/Sign in/);
    await click(/Open an existing tracker/);
    expect(
      await screen.findByRole("heading", {
        name: "Use “Mine” as your tracker?",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        `It doesn't look like a tracker yet. ${PRODUCT_NAME} will add to the tab “Budget”: the columns Company, Status; and the tabs Statuses, Settings. It has 3 rows; nothing is removed, and rows are then kept sorted by status and date.`,
      ),
    ).toBeTruthy();
    expect(rpc).not.toHaveBeenCalledWith("tracker.open", expect.anything());
    await click("Use this spreadsheet");
    expect(rpc).toHaveBeenCalledWith("tracker.open", {
      type: "google-sheets",
      fileId: "f1",
      name: "Mine",
    });
  });

  it("confirm step says 1 row for a single row", async () => {
    const rpc = vi.fn(async (method: string) =>
      method === "tracker.inspect"
        ? {
            tab: "Budget",
            isTracker: false,
            missingColumns: ["Company"],
            missingTabs: ["Statuses"],
            dataRows: 1,
            canEdit: true,
          }
        : snap(),
    );
    setup({
      rpc,
      spreadsheet: vi.fn(async () => ({ fileId: "f1", name: "Mine" })),
    });
    await click(/Sign in/);
    await click(/Open an existing tracker/);
    const copy = await screen.findByText(
      `It doesn't look like a tracker yet. ${PRODUCT_NAME} will add to the tab “Budget”: the columns Company; and the tabs Statuses. It has 1 row; nothing is removed, and rows are then kept sorted by status and date.`,
    );
    expect(copy.textContent).toContain("1 row");
    expect(copy.textContent).not.toContain("1 rows");
  });

  describe("view-only spreadsheet", () => {
    const viewOnly = (isTracker: boolean) =>
      vi.fn(async (method: string) =>
        method === "tracker.inspect"
          ? { ...TRACKER_PREVIEW, isTracker, canEdit: false }
          : snap(),
      );
    const pick = () => vi.fn(async () => ({ fileId: "f1", name: "Mine" }));

    it("a view-only tracker explains and opens read-only", async () => {
      const rpc = viewOnly(true);
      setup({ rpc, spreadsheet: pick() });
      await click(/Sign in/);
      await click(/Open an existing tracker/);
      const h = await screen.findByRole("heading", {
        name: "View-only spreadsheet",
      });
      expect(document.activeElement).toBe(h);
      expect(document.title).toContain("View-only spreadsheet");
      expect(
        screen.getByText(
          `“Mine” is view-only. ${PRODUCT_NAME} can read it to show statuses on LinkedIn, but can't add jobs, change settings, colour or sort it. Ask the owner for edit access to get those.`,
        ),
      ).toBeTruthy();
      expect(rpc).not.toHaveBeenCalledWith("tracker.open", expect.anything());
      await click("Use it read-only");
      expect(rpc).toHaveBeenCalledWith("tracker.open", {
        type: "google-sheets",
        fileId: "f1",
        name: "Mine",
      });
      expect(await screen.findByText("All set")).toBeTruthy();
    });

    it("Pick another on the confirm step goes back to the choice", async () => {
      setup({ rpc: viewOnly(true), spreadsheet: pick() });
      await click(/Sign in/);
      await click(/Open an existing tracker/);
      await click("Pick another");
      expect(
        await screen.findByText(
          "Start a new tracker or use one you already have?",
        ),
      ).toBeTruthy();
    });

    it("a view-only non-tracker is refused; Back and Pick another work", async () => {
      const rpc = viewOnly(false);
      const spreadsheet = pick();
      setup({ rpc, spreadsheet });
      await click(/Sign in/);
      await click(/Open an existing tracker/);
      expect(
        await screen.findByText(
          `“Mine” is view-only and has no Company and Title columns, so ${PRODUCT_NAME} can't use it. Ask the owner for edit access, or pick another spreadsheet.`,
        ),
      ).toBeTruthy();
      expect(
        screen.queryByRole("button", { name: "Use it read-only" }),
      ).toBeNull();
      expect(rpc).not.toHaveBeenCalledWith("tracker.open", expect.anything());
      await click("Pick another");
      await vi.waitFor(() => expect(spreadsheet).toHaveBeenCalledTimes(2));
      await click("Back");
      expect(
        await screen.findByText(
          "Start a new tracker or use one you already have?",
        ),
      ).toBeTruthy();
    });
  });

  it("confirm step leaves out an empty columns list", async () => {
    const rpc = vi.fn(async (method: string) =>
      method === "tracker.inspect"
        ? {
            tab: "Budget",
            isTracker: false,
            missingColumns: [],
            missingTabs: ["Statuses"],
            dataRows: 3,
            canEdit: true,
          }
        : snap(),
    );
    setup({
      rpc,
      spreadsheet: vi.fn(async () => ({ fileId: "f1", name: "Mine" })),
    });
    await click(/Sign in/);
    await click(/Open an existing tracker/);
    const copy = await screen.findByText(
      `It doesn't look like a tracker yet. ${PRODUCT_NAME} will add to the tab “Budget”: the tabs Statuses. It has 3 rows; nothing is removed, and rows are then kept sorted by status and date.`,
    );
    expect(copy.textContent).not.toContain("the columns ;");
  });

  it("a cancelled sign-in stays on the first step", async () => {
    const rpc = vi.fn(async () => snap());
    const interactive = vi.fn(async () => {
      throw new TrackerError(
        "SignInCancelled",
        "The user did not approve access.",
      );
    });
    setup({ rpc, getToken: signedOut(interactive) });
    await click(/Sign in/);
    await vi.waitFor(() => expect(interactive).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.queryByRole("button", { name: /Back/ })).toBeNull();
    const again = (await screen.findByRole("button", {
      name: /Sign in with Google/,
    })) as HTMLButtonElement;
    await vi.waitFor(() => expect(again.disabled).toBe(false));
    expect(rpc).not.toHaveBeenCalled();
  });

  it("a real sign-in failure shows an error with retry, and Back returns to sign-in", async () => {
    const interactive = vi
      .fn()
      .mockRejectedValueOnce(new TrackerError("AuthExpired", "Network error"))
      .mockRejectedValueOnce(new TrackerError("AuthExpired", "Network error"))
      .mockResolvedValue("tok");
    setup({ getToken: signedOut(interactive) });
    await click(/Sign in/);
    expect(await screen.findByText(EXPIRED_COPY)).toBeTruthy();
    await click(/Back/);
    expect(
      await screen.findByRole("button", { name: /Sign in with Google/ }),
    ).toBeTruthy();
    await click(/Sign in/);
    expect(await screen.findByText(EXPIRED_COPY)).toBeTruthy();
    await click(/Try again/);
    expect(await screen.findByText(/Start a new tracker/)).toBeTruthy();
  });

  it("Open an existing tracker: disables the button while the pick is in flight, then opens", async () => {
    let finish!: (v: { fileId: string; name: string }) => void;
    const spreadsheet = vi.fn(
      () =>
        new Promise((r) => {
          finish = r;
        }),
    );
    const { rpc } = setup({ spreadsheet });
    await click(/Sign in/);
    await click(/Open an existing tracker/);
    const button = screen.getByRole("button", {
      name: /Open an existing tracker/,
    }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    expect(spreadsheet).toHaveBeenCalledWith(
      expect.objectContaining({ token: "tok" }),
    );
    finish({ fileId: "f1", name: "Mine" });
    await screen.findByText("All set");
    expect(rpc).toHaveBeenCalledWith("tracker.open", {
      type: "google-sheets",
      fileId: "f1",
      name: "Mine",
    });
  });

  it("a cancelled pick goes back to the choice step", async () => {
    setup({ spreadsheet: vi.fn(async () => null) });
    await click(/Sign in/);
    await click(/Open an existing tracker/);
    const button = (await screen.findByRole("button", {
      name: /Open an existing tracker/,
    })) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
  });

  it("a picker load failure shows the message with retry", async () => {
    const spreadsheet = vi
      .fn()
      .mockRejectedValueOnce(new TrackerError("PickerUnavailable", "x"))
      .mockResolvedValue({ fileId: "f", name: "n" });
    setup({ spreadsheet });
    await click(/Sign in/);
    await click(/Open an existing tracker/);
    expect(await screen.findByText(PICKER_COPY)).toBeTruthy();
    await click(/Try again/);
    expect(await screen.findByText("All set")).toBeTruthy();
    expect(spreadsheet).toHaveBeenCalledTimes(2);
  });

  it("disables sign-in while it is pending", async () => {
    let finish!: (t: string) => void;
    const interactive = vi.fn(
      () =>
        new Promise<string>((r) => {
          finish = r;
        }),
    );
    setup({
      rpc: vi.fn(async () => undefined),
      getToken: signedOut(interactive),
    });
    await click(/Sign in/);
    const b = screen.getByRole("button", {
      name: /Sign in/,
    }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
    await fireEvent.click(b);
    expect(interactive).toHaveBeenCalledTimes(1);
    finish("tok");
    expect(await screen.findByText(/Start a new tracker/)).toBeTruthy();
  });

  it("disables Create a new tracker while a Sheets pick is in flight", async () => {
    setup({
      rpc: vi.fn(async () => undefined),
      spreadsheet: vi.fn(() => new Promise(() => {})),
    });
    await click(/Sign in/);
    await click(/Open an existing tracker/);
    const b = screen.getByRole("button", {
      name: /Create a new tracker/,
    }) as HTMLButtonElement;
    expect(b.disabled).toBe(true);
  });

  it("the error step has a Back button that returns to the choice step", async () => {
    const rpc = vi.fn(async (method: string) => {
      if (method === "auth.changed") return undefined;
      throw new TrackerError("SchemaInvalid", "The Status column is missing");
    });
    setup({ rpc });
    await click(/Sign in/);
    await click(/Create a new tracker/);
    await click(/Create tracker/);
    await screen.findByText("The Status column is missing");
    await click(/Back/);
    expect(await screen.findByText(/Start a new tracker/)).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("the done step does not say All set when the load failed", async () => {
    const rpc = vi.fn(async (method: string) => {
      const s = snap({
        error: { code: "Offline", message: "No connection to Google" },
        stale: true,
      });
      return method === "tracker.create"
        ? { snapshot: s, folderMoveFailed: false }
        : s;
    });
    setup({ rpc });
    await click(/Sign in/);
    await click(/Create a new tracker/);
    await click(/Create tracker/);
    expect(await screen.findByText(/No connection to Google/)).toBeTruthy();
    expect(screen.queryByText("All set")).toBeNull();
  });

  it("the done step does not say All set for a stale snapshot without an error", async () => {
    setup({
      rpc: vi.fn(async (method: string) => {
        const s = snap({ stale: true });
        return method === "tracker.create"
          ? { snapshot: s, folderMoveFailed: false }
          : s;
      }),
    });
    await click(/Sign in/);
    await click(/Create a new tracker/);
    await click(/Create tracker/);
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.queryByText("All set")).toBeNull();
  });

  it("calls onCancel from Cancel on the first step and onFinished from Open board", async () => {
    const onFinished = vi.fn();
    const onCancel = vi.fn();
    setup({ extra: { onFinished, onCancel } });
    await click(/Cancel/);
    expect(onCancel).toHaveBeenCalledTimes(1);
    await click(/Sign in/);
    await click(/Create a new tracker/);
    await click(/Create tracker/);
    await screen.findByText("All set");
    await click(/Open board/);
    expect(onFinished).toHaveBeenCalledTimes(1);
  });

  it("the done step links to the sheet as Open sheet", async () => {
    setup();
    await click(/Sign in/);
    await click(/Create a new tracker/);
    await click(/Create tracker/);
    await screen.findByText("All set");
    expect(screen.getByRole("link", { name: "Open sheet" })).toBeTruthy();
  });

  it("open with pending writes offers the discard and retries with the same file", async () => {
    const rpc = vi.fn(async (method: string, params?: unknown) => {
      if (method === "auth.changed") return undefined;
      if (method === "tracker.load") return snap({ pendingWrites: 3 });
      if (method === "tracker.inspect") return { ...TRACKER_PREVIEW };
      if (!(params as { discardPending?: boolean }).discardPending)
        throw new TrackerError("PendingWrites", "Some changes are pending");
      return snap();
    });
    setup({
      rpc,
      spreadsheet: vi.fn(async () => ({ fileId: "f1", name: "Mine" })),
    });
    await click(/Sign in/);
    await click(/Open an existing tracker/);
    expect(await screen.findByText("Discard 3 pending writes?")).toBeTruthy();
    await click(/Discard and continue/);
    expect(await screen.findByText("All set")).toBeTruthy();
    expect(rpc).toHaveBeenLastCalledWith("tracker.open", {
      type: "google-sheets",
      fileId: "f1",
      name: "Mine",
      discardPending: true,
    });
  });

  it("keeping the pending writes goes back without discarding", async () => {
    const rpc = vi.fn(async (method: string) => {
      if (method === "auth.changed") return undefined;
      if (method === "tracker.load") return snap({ pendingWrites: 2 });
      throw new TrackerError("PendingWrites", "Some changes are pending");
    });
    setup({ rpc });
    await click(/Sign in/);
    await click(/Create a new tracker/);
    await click(/Create tracker/);
    await screen.findByText("Discard 2 pending writes?");
    await click(/Keep/);
    expect(await screen.findByText(/Start a new tracker/)).toBeTruthy();
    expect(
      rpc.mock.calls.some(
        (c) =>
          (c as unknown[])[1] !== undefined &&
          ((c as unknown[])[1] as { discardPending?: boolean }).discardPending,
      ),
    ).toBe(false);
  });
  describe("steps", () => {
    it("the sign-in step carries no note about LinkedIn's terms", async () => {
      setup();
      await screen.findByRole("button", { name: /Sign in/ });
      expect(document.body.textContent).not.toMatch(/User Agreement|LinkedIn/);
    });

    it("focus moves to the step heading and the title follows", async () => {
      setup();
      await click(/Sign in/);
      const choose = await screen.findByRole("heading", { level: 2 });
      expect(choose.getAttribute("tabindex")).toBe("-1");
      expect(document.activeElement).toBe(choose);
      expect(document.title).toBe(`${PRODUCT_NAME} – ${choose.textContent}`);
      await click(/Create a new tracker/);
      const mode = await screen.findByRole("heading", { level: 2 });
      expect(mode.textContent).toBe("How should statuses work?");
      expect(document.activeElement).toBe(mode);
      expect(screen.getAllByRole("heading", { level: 2 })).toHaveLength(1);
    });

    it("the page title is restored when onboarding goes away", async () => {
      document.title = "Settings";
      const { unmount } = setup();
      await screen.findByRole("button", { name: /Sign in/ });
      expect(document.title).toBe(
        `${PRODUCT_NAME} – Connect your Google account`,
      );
      unmount();
      expect(document.title).toBe("Settings");
    });

    it("Enter in the name field creates the tracker", async () => {
      const { rpc } = setup();
      await click(/Sign in/);
      await click(/Create a new tracker/);
      const name = (await screen.findByLabelText("Name")) as HTMLInputElement;
      const form = name.closest("form") as HTMLFormElement;
      expect(form).not.toBeNull();
      await fireEvent.input(name, { target: { value: "Search" } });
      await fireEvent.submit(form);
      await screen.findByText("All set");
      expect(rpc).toHaveBeenCalledWith(
        "tracker.create",
        expect.objectContaining({ title: "Search" }),
      );
    });

    it("Enter does not create with a blank name", async () => {
      const { rpc } = setup();
      await click(/Sign in/);
      await click(/Create a new tracker/);
      const name = (await screen.findByLabelText("Name")) as HTMLInputElement;
      await fireEvent.input(name, { target: { value: " " } });
      await fireEvent.submit(name.closest("form") as HTMLFormElement);
      expect(rpc).not.toHaveBeenCalledWith("tracker.create", expect.anything());
    });

    it("the error step shows friendly copy and hides the raw detail", async () => {
      const rpc = vi.fn(async (m: string) => {
        if (m === "tracker.create") throw new Error("HTTP 500 {internal}");
        return undefined;
      });
      setup({ rpc });
      await click(/Sign in/);
      await click(/Create a new tracker/);
      await click(/Create tracker/);
      const alert = await screen.findByRole("alert");
      expect(alert.textContent).toBe("Something went wrong. Try again.");
      const details = document.querySelector("details") as HTMLDetailsElement;
      expect(details.open).toBe(false);
      expect(details.textContent).toContain("HTTP 500 {internal}");
      expect(alert.textContent).not.toContain("500");
      const h2 = screen.getByRole("heading", { level: 2 });
      expect(document.activeElement).toBe(h2);
    });
  });

  describe("using another Google account", () => {
    const signedIn = () => vi.fn(async () => "cached");

    it("is offered on the new-or-existing choice and goes back to sign-in", async () => {
      const { signOut, rpc } = setup({ getToken: signedIn() });
      await click("Use another account");
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(rpc).toHaveBeenCalledWith("auth.changed", { signedIn: false });
      expect(
        await screen.findByRole("button", { name: /Sign in with Google/ }),
      ).toBeTruthy();
      expect(screen.getByText(/Step 1 of 3/)).toBeTruthy();
    });

    it("is offered on the new tracker form", async () => {
      const { signOut } = setup({ getToken: signedIn() });
      await click(/Create a new tracker/);
      await screen.findByText("How should statuses work?");
      await click("Use another account");
      expect(signOut).toHaveBeenCalledTimes(1);
      expect(
        await screen.findByRole("button", { name: /Sign in with Google/ }),
      ).toBeTruthy();
    });

    it("step 2 shows two choice cards named by their titles and described by their text", async () => {
      setup({ getToken: signedIn() });
      for (const [name, desc] of [
        ["Create a new tracker", /new Google Sheet, set up and ready/],
        ["Open an existing tracker", /sheet you already use/],
      ] as const) {
        const card = await screen.findByRole("button", { name });
        expect(card.classList.contains("primary")).toBe(false);
        expect(card).toHaveProperty("type", "button");
        const id = card.getAttribute("aria-describedby") ?? "";
        expect(document.getElementById(id)?.textContent).toMatch(desc);
      }
    });

    it("is a quiet link: in the footer of the choice, at the end of the actions row on the form", async () => {
      setup({ getToken: signedIn() });
      const link = () =>
        screen.getByRole("button", { name: "Use another account" });
      await screen.findByRole("button", { name: /Create a new tracker/ });
      expect(link().classList.contains("link")).toBe(true);
      expect(link().classList.contains("danger")).toBe(false);
      expect(link().closest(".footer")).not.toBeNull();
      await click(/Create a new tracker/);
      const own = await screen.findByRole("button", { name: /Create tracker/ });
      expect(link().parentElement).toBe(own.parentElement);
      expect(link().parentElement?.classList.contains("actions")).toBe(true);
      expect(screen.queryByText(/Signed in with Google/)).toBeNull();
    });

    it("is not offered before sign-in", async () => {
      setup();
      await screen.findByRole("button", { name: /Sign in with Google/ });
      expect(
        screen.queryByRole("button", { name: "Use another account" }),
      ).toBeNull();
    });
  });
});
