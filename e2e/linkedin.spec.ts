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

test("flag-only badges are a neutral chip without a dot", async ({
  linkedin,
}) => {
  await expect(linkedin.reasons.first()).toBeAttached();
  const chips = await linkedin.chips();
  const flagged = chips.filter((c) => c.kind === "linkedin");
  expect(flagged.length).toBeGreaterThanOrEqual(6);
  for (const c of flagged) {
    expect(c.status).toMatch(/ on LinkedIn$/);
    expect(c.details).toBe("");
    expect(c.sentence).toBe(c.status);
    expect(c.partsHidden).toBe(true);
    expect(c.statusBackground).toBe("rgb(236, 234, 228)"); // neutral light fallback
  }
});

test("a coloured label tints the status part of its chip", async ({
  linkedin,
  worker,
}) => {
  await expect(linkedin.refreshButton).toBeVisible();
  const tone = {
    light: { bg: "#d9f0e0", ink: "#1d5a31", dot: "#2f8f4e" },
    dark: { bg: "#1f3a29", ink: "#a8e6bd", dot: "#5fc27f" },
  };
  // The page's own startup load overwrites sh:page when it finishes, so seed until a chip shows it.
  await expect
    .poll(async () => {
      await worker.set("session", "sh:page", {
        rows: [
          {
            company: "ALTEN",
            title: "AI Tech Lead",
            status: ["Applied"],
            addedOn: "2026-11-01",
          },
        ],
        loadedAt: Date.now(),
        freshMinutes: 720,
        tones: { applied: tone },
      });
      return (await linkedin.chips()).map((c) => c.status);
    })
    .toContain("Applied");
  const chip = (await linkedin.chips()).find((c) => c.status === "Applied");
  expect(chip).toMatchObject({
    kind: "tracked",
    details: "added 1 Nov",
    sentence: "In tracker: Applied · added 1 Nov",
    partsHidden: true,
    statusBackground: "rgb(217, 240, 224)",
  });
});
