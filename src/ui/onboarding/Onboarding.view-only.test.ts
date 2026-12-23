// @vitest-environment happy-dom
import { screen } from "@testing-library/svelte";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { siteNames } from "@/sites/catalog";
import { until } from "@@/test/helpers/until";
import {
  click,
  setupGoogle,
  snap,
  TRACKER_PREVIEW,
  skipSites,
} from "@@/test/helpers/onboarding";

afterEach(() => {
  document.title = "";
});

describe("Onboarding", () => {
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
      await setupGoogle({ rpc, spreadsheet: pick() });
      await click(/Sign in/);
      await click(/Open an existing tracker/);
      const h = await screen.findByRole("heading", {
        name: "View-only spreadsheet",
      });
      expect(document.activeElement).toBe(h);
      expect(document.title).toContain("View-only spreadsheet");
      expect(
        screen.getByText(
          `“Mine” is view-only. ${PRODUCT_NAME} can read it to show statuses on ${siteNames()}, but can't add jobs, change settings, colour or sort it. Ask the owner for edit access to get those.`,
        ),
      ).toBeTruthy();
      expect(rpc).not.toHaveBeenCalledWith("tracker.open", expect.anything());
      await click("Use it read-only");
      expect(rpc).toHaveBeenCalledWith("tracker.open", {
        type: "google-sheets",
        fileId: "f1",
        name: "Mine",
      });
      await skipSites();
    });

    it("Pick another on the confirm step goes back to the choice", async () => {
      await setupGoogle({ rpc: viewOnly(true), spreadsheet: pick() });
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
      await setupGoogle({ rpc, spreadsheet });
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
      await until(() => expect(spreadsheet).toHaveBeenCalledTimes(2));
      await click("Back");
      expect(
        await screen.findByText(
          "Start a new tracker or use one you already have?",
        ),
      ).toBeTruthy();
    });
  });
});
