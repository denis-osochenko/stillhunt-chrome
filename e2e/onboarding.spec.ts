import { expect, test } from "./fixtures";
import { OnboardingPage } from "./pages/onboarding.page";

test("install opens onboarding", async ({ context, extensionId }) => {
  // The extension opens this tab itself on install; poll, since a new tab's URL settles after its event.
  const find = () => OnboardingPage.findInstalledTab(context, extensionId);
  await expect.poll(find, { timeout: 10_000 }).toBeDefined();
  const tab = find();
  if (!tab) throw new Error("onboarding tab missing");
  await expect(tab.signInButton).toBeVisible();
});

test("extension pages draw no empty message boxes and no ring on the focused heading", async ({
  onboarding,
}) => {
  await onboarding.open();
  await expect(onboarding.heading).toBeFocused();
  // The heading is focused by script so screen readers announce the step; it is not a keyboard stop.
  expect(await onboarding.headingOutline()).toBe("none");
  // Live regions stay in the page while empty, so their text is announced when it appears; they must take no space.
  const boxes = await onboarding.measureLiveRegions();
  expect(boxes).toEqual([
    { role: "alert", height: 0, border: "0px" },
    { role: "status", height: 0, border: "0px" },
  ]);
});

test("onboarding shows step 1 of 3 and the two promises", async ({
  onboarding,
}) => {
  await onboarding.open();
  await expect(onboarding.progressCaption).toHaveText(
    "Step 1 of 3: connect, pick a tracker, done",
  );
  await expect(onboarding.neverReadsPromise).toBeVisible();
});

test("the progress caption sits clear of the strip above it", async ({
  onboarding,
}) => {
  await onboarding.open();
  await expect(onboarding.progressCaption).toBeVisible();
  expect(await onboarding.captionGap()).toBeGreaterThanOrEqual(12);
});
