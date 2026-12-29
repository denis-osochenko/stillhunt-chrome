import { expect, test } from "./fixtures";
import { PopupPage } from "./pages/popup.page";

const MAIN = [
  ["Company", "Title", "Link", "Status", "Added on", "Updated on"],
  ["Acme", "Staff Engineer", "", "Applied", "2026-10-30", "2026-10-30"],
];
const DETAILS = [
  ["Name", "Value"],
  ["Phone", "+48 555 010 199"],
  ["Email", ""],
  ["LinkedIn", "https://linkedin.com/in/alex-morgan-example"],
  ["PIN", "007"],
  ["Formula", "=SUM(A1)"],
];
const EMPTY = DETAILS.map(([name], i) => [name ?? "", i === 0 ? "Value" : ""]);

test("copies a detail exactly as stored, and keeps the form (M1, M2, M9, M14)", async ({
  google,
  popup,
}) => {
  await google.connect({ main: MAIN, details: DETAILS });
  const band = popup.details;
  await band.stubClipboard();
  await popup.open();
  await expect(band.buttons).toHaveText([
    "Phone",
    "LinkedIn",
    "PIN",
    "Formula",
  ]);
  await expect(popup.company).toBeFocused();
  const { footer, band: bottom } = await band.layout();
  expect(bottom).toBeGreaterThan(footer);

  await popup.company.fill("Globex");
  await band.button("Phone").click();
  await expect(band.status).toHaveText("Phone copied");
  await expect(band.edit).toBeHidden();
  // The next copy replaces the outcome at once.
  await band.button("PIN").click();
  await expect(band.status).toHaveText("PIN copied");
  await band.button("Formula").click();
  await band.button("LinkedIn").click();
  expect(await band.copied()).toEqual([
    "+48 555 010 199",
    "007",
    "=SUM(A1)",
    "https://linkedin.com/in/alex-morgan-example",
  ]);
  await expect(band.edit).toBeVisible();
  await expect(band.status).toHaveText("");

  await band.failCopies(true);
  await band.button("Phone").click();
  await expect(band.status).toHaveText("Couldn't copy Phone");
  await expect(popup.company).toHaveValue("Globex");

  await popup.title.fill("Engineer");
  await popup.addButton.click();
  await expect(popup.addAnotherButton).toBeVisible();
  await expect(band.buttons).toHaveCount(4);
  const { main, details } = google.api.tables();
  expect(JSON.stringify(main)).not.toContain("+48");
  expect(details).toEqual(DETAILS);
});

test("the band stays in view within 600px, however many details there are", async ({
  google,
  popup,
}) => {
  await google.connect({
    main: MAIN,
    details: [
      ["Name", "Value"],
      ...Array.from({ length: 30 }, (_, i) => [`Detail number ${i}`, "x"]),
    ],
  });
  await popup.open();
  await expect(popup.details.buttons).toHaveCount(30);
  await popup.fitToContent();
  const { footer, band, popup: height } = await popup.details.layout();
  expect(height).toBeLessThanOrEqual(600);
  expect(band).toBeLessThanOrEqual(600);
  expect(footer).toBeLessThan(band);
});

test("after a lapsed sign-in the last good copy can still be copied, without Edit (M3)", async ({
  google,
  popup,
  options,
}) => {
  await google.connect({ main: MAIN, details: DETAILS });
  await options.open();
  await expect(options.details.value("PIN")).toHaveValue("007");
  await google.signOut();
  // The next load finds out, and keeps the copy.
  await options.refresh();
  await expect(options.signedOutMessage).toBeVisible();
  const band = popup.details;
  await band.stubClipboard();
  await popup.open();
  await expect(popup.signInMessage).toBeVisible();
  await band.button("PIN").click();
  await expect(band.status).toHaveText("PIN copied");
  expect(await band.copied()).toEqual(["007"]);
  await expect(band.edit).toHaveCount(0);
});

test("a read-only tracker has the details without Edit; no tracker has no band (M3)", async ({
  google,
  popup,
}) => {
  await popup.open();
  await expect(popup.setupMessage).toBeVisible();
  await expect(popup.details.heading).toHaveCount(0);
  await google.connect({ main: MAIN, details: DETAILS });
  google.viewOnly();
  await popup.open();
  await expect(popup.details.buttons).toHaveCount(4);
  await expect(popup.details.edit).toHaveCount(0);
});

test("with nothing filled in, Add opens Settings at the section (M3, M4)", async ({
  appTabs,
  google,
  popup,
}) => {
  await google.connect({ main: MAIN, details: EMPTY });
  await appTabs.closeAll();
  await popup.open();
  await expect(popup.details.buttons).toHaveCount(0);
  await popup.details.add.click();
  await expect.poll(() => appTabs.count()).toBe(1);
  await expect(appTabs.settings().details.heading).toBeFocused();
});

test("Edit uses the open page, wherever it is, and opens the section again (M4)", async ({
  appTabs,
  context,
  google,
  extensionId,
  popup,
}) => {
  await google.connect({ main: MAIN, details: DETAILS });
  // The one app tab is the set-up page the install opened.
  expect(appTabs.count()).toBe(1);
  await popup.open();
  await popup.details.edit.click();
  const settings = appTabs.settings();
  await expect(settings.details.heading).toBeFocused();
  await expect(settings.details.heading).toBeInViewport();
  const place = await settings.details.headingPlace();
  expect(place.heading).toBeGreaterThanOrEqual(place.header);
  expect(place.heading - place.header).toBeLessThan(60);

  await settings.details.name(0).focus();
  await expect(settings.details.heading).not.toBeFocused();
  // Edit closes a real popup; here it may close the tab that stands in for it.
  const again = new PopupPage(await context.newPage(), extensionId);
  await again.open();
  await again.details.edit.click();
  await expect(settings.details.heading).toBeFocused();
  expect(appTabs.count()).toBe(1);
});

test("nothing a content script can read holds the details (M14)", async ({
  google,
  popup,
  worker,
}) => {
  await google.connect({ main: MAIN, details: DETAILS });
  await popup.open();
  await expect(popup.details.buttons).toHaveCount(4);
  const page = JSON.stringify(await worker.storageGet("session", "sh:page"));
  expect(page).toContain("Acme");
  for (const secret of ["+48", "linkedin.com/in", "007", "PIN"])
    expect(page).not.toContain(secret);
  expect(await worker.permissions()).toEqual([
    "storage",
    "identity",
    "activeTab",
    "scripting",
  ]);
});
