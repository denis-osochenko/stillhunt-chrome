// @vitest-environment happy-dom
import { fireEvent, screen, waitFor } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { fakeExcelFiles, renderSection } from "@@/test/helpers/services";
import { settingsSnap } from "@@/test/helpers/settings";
import AccountSection from "./AccountSection.svelte";

describe("AccountSection for an Excel file", () => {
  it("replaces Account with Disconnect, and only forgets the file", async () => {
    const result = settingsSnap({ backend: null, source: null });
    const rpc = vi.fn(async () => result);
    const signOut = vi.fn(async () => {});
    const onDisconnected = vi.fn();
    const snapshot = settingsSnap({
      backend: "excel",
      source: { name: "Job tracker.xlsx", id: "h1" },
    });
    renderSection(
      AccountSection,
      { snapshot, rpc, signOut, onDisconnected },
      { files: fakeExcelFiles() },
    );
    expect(screen.queryByText("Account")).toBeNull();
    expect(
      screen.getByText(
        `${PRODUCT_NAME} forgets this file. The file itself is not changed.`,
      ),
    ).toBeTruthy();
    await fireEvent.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(onDisconnected).toHaveBeenCalledWith(result));
    expect(rpc).toHaveBeenCalledWith("tracker.disconnect", undefined);
    expect(signOut).not.toHaveBeenCalled();
  });
});
