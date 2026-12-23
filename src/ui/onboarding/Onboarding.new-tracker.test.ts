// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TrackerError } from "@/errors";
import { MAX_NAME_LENGTH } from "@/config";
import { trackerTitle } from "@/tracker/title";
import { until } from "@@/test/helpers/until";
import {
  click,
  created,
  defaultTitle,
  PICKER_COPY,
  setupGoogle,
  snap,
  skipSites,
} from "@@/test/helpers/onboarding";

afterEach(() => {
  document.title = "";
});

describe("Onboarding", () => {
  describe("new tracker location and mode", () => {
    const title = trackerTitle(new Date());
    const goToMode = async () => {
      await click(/Sign in/);
      await click(/Create a new tracker/);
    };
    const createCalls = (rpc: ReturnType<typeof vi.fn>) =>
      rpc.mock.calls.filter((c) => c[0] === "tracker.create");

    it("new tracker form: default mode, mode examples, Tracker file section, name cap", async () => {
      await setupGoogle();
      await goToMode();
      const radios = screen.getAllByRole("radio") as HTMLInputElement[];
      expect(radios[0]?.value).toBe("history");
      expect(radios[0]?.checked).toBe(true);
      const single = (await screen.findByLabelText(/One status per job/))
        .parentElement as HTMLElement;
      const history = screen.getByLabelText(/Status history/)
        .parentElement as HTMLElement;
      expect(single.textContent).toContain("Status: Tech interview");
      expect(history.textContent).toContain(
        "Status: Applied, Recruiter screen, Tech interview",
      );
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
      expect(name.maxLength).toBe(MAX_NAME_LENGTH);
    });

    it("Create tracker sends the edited name, trimmed", async () => {
      const { rpc } = await setupGoogle();
      await goToMode();
      await fireEvent.click(screen.getByLabelText(/One status per job/));
      await fireEvent.input(await screen.findByLabelText("Name"), {
        target: { value: "  Search 2027  " },
      });
      await click(/Create tracker/);
      await skipSites();
      expect(createCalls(rpc)[0]?.[1]).toEqual({
        type: "google-sheets",
        statusMode: "single",
        title: "Search 2027",
      });
    });

    it("a blank name disables Create tracker", async () => {
      await setupGoogle();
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
      await setupGoogle({ folder });
      await goToMode();
      await click(/Change/);
      await screen.findByText("Folder “Job search”");
      expect(folder).toHaveBeenCalledWith(
        expect.objectContaining({ token: "tok" }),
      );
      await click(/Change/);
      await until(() => expect(folder).toHaveBeenCalledTimes(2));
      expect(screen.getByText("Folder “Job search”")).toBeTruthy();
    });

    it("without a pick no folderId is sent", async () => {
      const { rpc } = await setupGoogle();
      await goToMode();
      await fireEvent.click(screen.getByLabelText(/One status per job/));
      await click(/Create tracker/);
      await skipSites();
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
      await setupGoogle({ rpc, folder });
      await goToMode();
      await click(/Change/);
      await screen.findByText("Folder “Job search”");
      await click(/Create tracker/);
      await screen.findByText(/Can't reach Google/);
      await click(/Try again/);
      await skipSites();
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
      await setupGoogle({ rpc, folder });
      await goToMode();
      await fireEvent.click(screen.getByLabelText(/One status per job/));
      await click(/Change/);
      await screen.findByText("Folder “Job search”");
      await click(/Create tracker/);
      await screen.findByText("Discard 1 pending writes?");
      await click(/Discard and continue/);
      await skipSites();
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
        const { unmount } = await setupGoogle({ rpc, folder });
        await goToMode();
        await click(/Change/);
        await screen.findByText("Folder “Job search”");
        await click(/Create tracker/);
        await skipSites();
        const note = screen.queryByText(
          "Couldn't move it to Job search; it's in My Drive.",
        );
        expect(note !== null).toBe(failed);
        unmount();
      }
    });

    it("Back returns to the new/existing choice", async () => {
      await setupGoogle();
      await goToMode();
      await click(/Back/);
      expect(await screen.findByText(/Start a new tracker/)).toBeTruthy();
    });

    it("disables Change and Create tracker while the folder pick is in flight", async () => {
      await setupGoogle({ folder: vi.fn(() => new Promise(() => {})) });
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
      await setupGoogle({ folder });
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
});
