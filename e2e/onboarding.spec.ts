import { expect, test } from "./fixtures";
import { OnboardingPage } from "./pages/onboarding.page";

test("an unseeded onboarding", async ({ context, extensionId, onboarding }) => {
  await test.step("install opens onboarding", async () => {
    // The extension opens this tab itself on install; poll, since a new tab's URL settles after its event.
    const find = () => OnboardingPage.findInstalledTab(context, extensionId);
    await expect.poll(find, { timeout: 10_000 }).toBeDefined();
    const tab = find();
    if (!tab) throw new Error("onboarding tab missing");
    await expect(tab.excelCard).toBeVisible();
    await expect(tab.googleCard).toBeVisible();
  });

  await onboarding.open();

  await test.step("extension pages draw no empty message boxes and no ring on the focused heading", async () => {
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

  await test.step("Google Sheets leads to step 1 of 3 and the two promises", async () => {
    await onboarding.chooseGoogleSheets();
    await expect(onboarding.signInButton).toBeVisible();
    await expect(onboarding.progressCaption).toHaveText(
      "Step 1 of 3: connect, pick a tracker, done",
    );
    await expect(onboarding.neverReadsPromise).toBeVisible();
  });

  await test.step("the progress caption sits clear of the strip above it", async () => {
    await expect(onboarding.progressCaption).toBeVisible();
    expect(await onboarding.captionGap()).toBeGreaterThanOrEqual(12);
  });
});

test("choice cards and page margins", async ({ onboarding }) => {
  await onboarding.openSignedIn();
  await expect(onboarding.choiceCards).toHaveCount(2);
  await onboarding.resize(1200);

  await test.step("adjacent cards have no side margin, only the grid gap", async () => {
    const g = await onboarding.choiceGeometry();
    expect(g.margins).toEqual([0, 0, 0, 0]);
    const [a, b] = g.rects;
    expect((b?.left ?? NaN) - (a?.right ?? NaN)).toBeCloseTo(g.gap, 1);
  });

  await test.step("a hovered card keeps the surface background and takes the heading-colour border", async () => {
    const card = onboarding.choiceCards.first();
    const surface = await onboarding.tokenColour("--sh-surface");
    const heading = await onboarding.tokenColour("--sh-heading");
    await card.hover();
    const hovered = await onboarding.paint(card);
    expect(hovered.border).toBe(heading);
    expect(hovered.background).toBe(surface);
  });

  await test.step("the column keeps side margins at 400 px and is 520 px wide at 1200 px", async () => {
    const wide = await onboarding.column();
    expect(wide.width).toBe(520);
    await onboarding.resize(400);
    const narrow = await onboarding.column();
    expect(narrow.left).toBe(16);
    expect(narrow.width).toBe(400 - 2 * 16);
  });
});

test("the Excel card leads to Create or open without a sign-in", async ({
  onboarding,
}) => {
  await onboarding.open();
  await onboarding.excelCard.click();
  await expect(onboarding.choiceCards).toHaveCount(2);
  await expect(onboarding.signInButton).toBeHidden();
});
