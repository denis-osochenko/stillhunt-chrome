import { must } from "../test/helpers/must";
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

test("flag-only badges are a quiet chip: no fill, no dot", async ({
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
    expect(c.statusBackground).toBe("rgba(0, 0, 0, 0)"); // outline only, no fill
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

test("a long chip stays one line, fades at the edge and shows its full text on hover", async ({
  linkedin,
  worker,
}) => {
  await expect(linkedin.refreshButton).toBeVisible();
  const row = {
    company: "ALTEN",
    title: "AI Tech Lead",
    status: ["Applied"],
    addedOn: "2026-11-01",
  };
  const tone = {
    light: { bg: "#d9f0e0", ink: "#1d5a31", dot: "#2f8f4e" },
    dark: { bg: "#1f3a29", ink: "#a8e6bd", dot: "#5fc27f" },
  };
  await expect
    .poll(async () => {
      await worker.set("session", "sh:page", {
        rows: [row],
        loadedAt: Date.now(),
        freshMinutes: 720,
        tones: { applied: tone },
      });
      return (await linkedin.chips()).map((c) => c.status);
    })
    .toContain("Applied");
  const tracked = async () =>
    must((await linkedin.chips()).find((c) => c.status === "Applied"));
  const flagged = async () =>
    must((await linkedin.chips()).find((c) => c.kind === "linkedin"));

  await linkedin.setListWidth(null);
  const wide = await tracked();
  expect(wide).toMatchObject({ clipped: false, title: "" });
  const oneLine = wide.height;

  await linkedin.setListWidth(150);
  await expect.poll(async () => (await tracked()).clipped).toBe(true);
  const narrow = await tracked();
  expect(narrow.height).toBe(oneLine);
  expect(narrow.title).toBe("Applied · added 1 Nov");
  expect(narrow.sentence).toBe("In tracker: Applied · added 1 Nov");
  await expect.poll(async () => (await flagged()).clipped).toBe(true);
  const quiet = await flagged();
  expect(quiet.height).toBe(oneLine);
  expect(quiet.title).toBe(quiet.status);

  await linkedin.setListWidth(null);
  await expect.poll(async () => (await tracked()).clipped).toBe(false);
  expect((await tracked()).title).toBe("");
  expect((await flagged()).title).toBe("");
});

test("in a grid column sized by its content (LinkedIn), a long chip stays inside its card and fades", async ({
  linkedin,
  worker,
}) => {
  await expect(linkedin.refreshButton).toBeVisible();
  // Same company, another title: the "Same company" chip carries this long title as its details.
  const row = {
    company: "ALTEN",
    title:
      "Senior Manager, Software Engineering (Card Platform, Payments Infrastructure, Risk and Fraud Prevention)",
    status: ["Rejected"],
    addedOn: "2026-11-01",
  };
  await expect
    .poll(async () => {
      await worker.set("session", "sh:page", {
        rows: [row],
        loadedAt: Date.now(),
        freshMinutes: 720,
        tones: {},
      });
      return (await linkedin.chips()).map((c) => c.kind);
    })
    .toContain("company");
  // Narrower than the chip, still wider than the fixture card's own content.
  await linkedin.setListWidth(420);
  await linkedin.putChipsInAutoGrid();
  const company = async () =>
    must((await linkedin.chips()).find((c) => c.kind === "company"));
  await expect.poll(async () => (await company()).clipped).toBe(true);

  // No chip stretched its card: each sits 16px in from both sides and fits inside its box.
  const chips = await linkedin.chips();
  const boxes = await linkedin.chipHostWidths();
  expect(boxes).toHaveLength(chips.length);
  boxes.forEach((b, i) => {
    expect(b.host).toBeLessThanOrEqual(b.card - 32 + 0.5);
    expect(must(chips[i]).width).toBeLessThanOrEqual(b.host + 0.5);
  });
  expect((await company()).title).toContain(
    "Senior Manager, Software Engineering",
  );
});
