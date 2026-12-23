// @vitest-environment happy-dom
import { fireEvent, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { PRODUCT_NAME } from "@/config";
import { until } from "@@/test/helpers/until";
import { fakeSiteServices } from "@@/test/helpers/services";
import { click, skipSites, setupGoogle } from "@@/test/helpers/onboarding";

const create = async () => {
  await click(/Sign in/);
  await click(/Create a new tracker/);
  await click(/Create tracker/);
};
const box = async () =>
  (await screen.findByRole("checkbox", {
    name: /LinkedIn/,
  })) as HTMLInputElement;

describe("Onboarding job sites step", () => {
  it("appears after create, with the intro and a Continue button", async () => {
    await setupGoogle();
    await create();
    expect(
      await screen.findByRole("heading", {
        name: "Show your tracker on job sites",
      }),
    ).toBeTruthy();
    expect(
      screen.getByText(
        `${PRODUCT_NAME} can mark jobs you've already dealt with right on the job site. This is optional: the tracker, the popup and the board work without it.`,
      ),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Continue" })).toBeTruthy();
    expect(screen.queryByText("All set")).toBeNull();
  });

  it("appears after opening an existing tracker", async () => {
    await setupGoogle({
      spreadsheet: vi.fn(async () => ({ fileId: "f", name: "Mine" })),
    });
    await click(/Sign in/);
    await click(/Open an existing tracker/);
    expect(
      await screen.findByText("Show your tracker on job sites"),
    ).toBeTruthy();
  });

  it("is unchecked by default and Done shows no site line", async () => {
    await setupGoogle();
    await create();
    expect((await box()).checked).toBe(false);
    await skipSites();
    expect(screen.queryByText(/Showing your tracker/)).toBeNull();
  });

  it("is pre-ticked when the permission is already granted", async () => {
    const sites = fakeSiteServices({ granted: vi.fn(async () => true) });
    await setupGoogle({ sites });
    await create();
    await until(async () => (await box()).checked);
  });

  it("ticking with a granted permission chooses the site and stays checked", async () => {
    const sites = fakeSiteServices({ grant: vi.fn(async () => true) });
    await setupGoogle({ sites });
    await create();
    await fireEvent.click(await box());
    await until(() => vi.mocked(sites.choose).mock.calls.length > 0);
    expect(sites.grant).toHaveBeenCalledWith("linkedin");
    expect(sites.choose).toHaveBeenCalledWith("linkedin", true);
    expect((await box()).checked).toBe(true);
    await skipSites();
    expect(screen.getByText("Showing your tracker on LinkedIn.")).toBeTruthy();
  });

  it("a refused permission leaves it unchecked, writes nothing, shows no error", async () => {
    const sites = fakeSiteServices({ grant: vi.fn(async () => false) });
    await setupGoogle({ sites });
    await create();
    await fireEvent.click(await box());
    await until(async () => !(await box()).checked);
    expect(sites.grant).toHaveBeenCalled();
    expect(sites.choose).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
    await skipSites();
    expect(screen.queryByText(/Showing your tracker/)).toBeNull();
  });

  it("unticking a checked site chooses off", async () => {
    const sites = fakeSiteServices({ granted: vi.fn(async () => true) });
    await setupGoogle({ sites });
    await create();
    await until(async () => (await box()).checked);
    await fireEvent.click(await box());
    await until(() => vi.mocked(sites.choose).mock.calls.length > 0);
    expect(sites.choose).toHaveBeenCalledWith("linkedin", false);
    expect((await box()).checked).toBe(false);
  });
});
