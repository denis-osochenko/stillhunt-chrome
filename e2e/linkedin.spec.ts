import { expect, test } from "./fixtures";

test("the content script decorates a results page", async ({ linkedin }) => {
  await expect(linkedin.refreshButton).toBeVisible();
  // Viewed and Saved marks LinkedIn renders dim a card with no tracker at all (the fixture has 6 and 2).
  await expect
    .poll(() => linkedin.strongDimmed.count())
    .toBeGreaterThanOrEqual(6);
  await expect(linkedin.container).toHaveCount(1);
  const orders = await linkedin.listOrders();
  expect(orders.some((o) => o !== "0")).toBe(true);
  expect(linkedin.errors).toEqual([]);
});

test("the page cannot see the tracker", async ({ linkedin }) => {
  await expect(linkedin.refreshButton).toBeVisible();
  await expect(linkedin.reasons.first()).toBeAttached();
  // Pill text lives in closed shadow roots, so it is not in the page's text.
  const text = await linkedin.bodyText();
  expect(text).not.toMatch(/Viewed on LinkedIn|In tracker|Company in tracker/);
});
