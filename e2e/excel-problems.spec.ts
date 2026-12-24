// excel PRD §14.1: refused files, withdrawn access and every other file problem.
import { sheetXml, miniXlsx } from "../test/helpers/workbook";
import { FILE, trackerFile } from "./pages/excel-file";
import { expect, test } from "./pages/excel-test";

const JOBS = [{ company: "Acme", status: "Saved", addedOn: "2026-11-01" }];
/**
 * How Excel stores a workbook with a password: not a zip but an OLE compound
 * file that holds an `EncryptedPackage` stream. This is the least of one.
 */
function encrypted(): Uint8Array {
  const bytes = new Uint8Array(1536);
  bytes.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  const view = new DataView(bytes.buffer);
  view.setUint16(30, 9, true); // 512-byte sectors
  view.setUint32(48, 1, true); // the directory is in sector 1
  view.setUint32(76, 0, true); // the allocation table is in sector 0
  view.setUint32(512 + 4, 0xfffffffe, true);
  [..."EncryptedPackage"].forEach((c, i) =>
    view.setUint16(1024 + 128 + i * 2, c.charCodeAt(0), true),
  );
  return bytes;
}
const DAMAGED = new TextEncoder().encode(
  "PK\u0003\u0004 this is not a workbook",
);

for (const [kind, bytes, message] of [
  [
    "password-protected",
    encrypted(),
    /has a password, so .* can't read it\. Remove the password in Excel, or pick another file\./,
  ],
  [
    "damaged",
    DAMAGED,
    /isn't an Excel file .* can read\. In Excel, save it as \.xlsx and try again\./,
  ],
] as const) {
  test(`M5: a ${kind} file is refused and left as it was`, async ({
    excel,
  }) => {
    await excel.write(bytes, "bad.xlsx");
    await excel.set({ "e2e:open": "bad.xlsx" });
    const page = await excel.setUp();
    await page
      .getByRole("button", { name: "Open an existing tracker" })
      .click();
    await expect(page.getByRole("alert")).toHaveText(message);
    await expect(
      page.getByRole("button", { name: "Pick another" }),
    ).toBeVisible();
    expect(await excel.read("bad.xlsx")).toEqual(bytes);
  });
}

test("M11: without access the board is read-only until Allow", async ({
  excel,
}) => {
  const page = await excel.connect(await trackerFile(JOBS));
  await excel.set({ "e2e:access": "withdrawn" });
  await expect(
    page.getByRole("status").filter({ hasText: "Allow access" }),
  ).toContainText(
    `Allow access to “${FILE}” to see the latest copy and make changes.`,
  );
  await expect(page.getByRole("article")).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Add job" })).toHaveCount(0);

  await page.getByRole("button", { name: "Allow" }).click();
  await expect(page.getByRole("button", { name: "Add job" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Allow" })).toHaveCount(0);
});

test("M11: the popup asks as part of the add and keeps the text when refused", async ({
  excel,
}) => {
  await (await excel.connect(await trackerFile(JOBS))).close();
  await excel.set({ "e2e:access": "withdrawn", "e2e:answer": "refuse" });
  const popup = await excel.page("popup.html");
  await popup.getByLabel("Company").fill("Umbrella");
  await popup.getByLabel("Title").fill("Ops");
  const add = popup.getByRole("button", { name: "Add to tracker" });
  await add.click();
  await expect(
    popup.getByText(/needs access to “.*” to add this job/),
  ).not.toHaveCount(0);
  await expect(popup.getByLabel("Company")).toHaveValue("Umbrella");
  expect(await excel.rows()).toHaveLength(1);

  await excel.set({ "e2e:answer": "grant" });
  await add.click();
  await expect(
    popup.getByRole("button", { name: "Add another" }),
  ).toBeVisible();
  expect(await excel.rows()).toHaveLength(2);
});

test("M12: a removed or damaged file is reported, and works again once restored", async ({
  excel,
}) => {
  const bytes = await trackerFile(JOBS);
  const page = await excel.connect(bytes);
  const alert = page.getByRole("alert");
  const addJob = page.getByRole("button", { name: "Add job" });
  const tidy = await excel.read();
  // The open page compares the file with its first look after a new snapshot,
  // so each change here waits for that look (excel LLD §8).
  const looked = () => page.waitForTimeout(1100);

  await excel.remove();
  await expect(alert).toContainText(
    `Can't use “${FILE}”: it was moved, renamed or deleted. Showing the copy from`,
  );
  await expect(page.getByRole("link", { name: "Set up again" })).toBeVisible();
  await expect(addJob).toHaveCount(0);
  await expect(page.getByRole("article")).toHaveCount(1);

  await looked();
  await excel.write(miniXlsx({ sheets: { List: sheetXml([["nothing"]]) } }));
  await expect(alert).toContainText("it has no Company and Title columns");

  await looked();
  await excel.write(DAMAGED);
  await expect(alert).toContainText("it isn't a readable Excel file");
  expect(await excel.read()).toEqual(DAMAGED);

  await looked();
  await excel.write(tidy);
  await expect(addJob).toBeVisible();
  await expect(alert).toHaveCount(0);
});

test("M12: a failed save leaves the file as it was and is reported", async ({
  excel,
  serviceWorker,
}) => {
  const page = await excel.connect(await trackerFile(JOBS));
  const before = await excel.read();
  await serviceWorker.evaluate(() => {
    Object.assign(FileSystemFileHandle.prototype, {
      createWritable: () =>
        Promise.reject(
          new DOMException("locked", "NoModificationAllowedError"),
        ),
    });
  });
  await page
    .getByRole("article")
    .filter({ hasText: "Acme" })
    .dragTo(page.getByRole("region", { name: "Applied", exact: true }));
  await expect(page.getByRole("alert")).toContainText(
    `Can't use “${FILE}”: another program is using it.`,
  );
  // The message stays: nothing loads again until something changes.
  await page.waitForTimeout(2500);
  await expect(page.getByRole("alert")).toContainText("another program");
  await expect(
    page
      .getByRole("region", { name: "Saved", exact: true })
      .getByRole("article"),
  ).toHaveCount(1);
  await expect(page.getByRole("button", { name: "Add job" })).toHaveCount(0);
  // Checked past the helper, which writes through the same method.
  expect(await excel.read()).toEqual(before);
});

test("M11: settings keep the notice and a long file name clear and in view", async ({
  excel,
}) => {
  const name = "A rather long name for the job tracker of 2026-12.xlsx";
  const page = await excel.connect(await trackerFile(JOBS), name);
  await excel.set({ "e2e:access": "withdrawn" });
  await page.goto(await excel.url("options.html#settings"));
  const notice = page.locator(".file-state");
  await expect(notice).toBeVisible();

  const box = async (locator: typeof notice) => {
    const found = await locator.boundingBox();
    expect(found).not.toBeNull();
    return found ?? { x: 0, width: 0 };
  };
  const close = await box(page.getByRole("button", { name: "Close settings" }));
  const amber = await box(notice);
  expect(amber.x + amber.width).toBeLessThanOrEqual(close.x);

  await page.setViewportSize({ width: 380, height: 760 });
  const shown = await box(page.getByTitle(name));
  expect(shown.x + shown.width).toBeLessThanOrEqual(380);
});
