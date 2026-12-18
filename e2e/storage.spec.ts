import { expect, test } from "./fixtures";

test("the content script's world cannot read the tracker storage", async ({
  linkedin,
  worker,
}) => {
  await linkedin.goto();
  await expect(linkedin.refreshButton).toBeVisible();
  // The worker stamps sh:version after it tried to restrict storage, so it is written here once it ran.
  await expect.poll(() => worker.storageGet("local", "sh:version")).toBe(1);

  for (const area of ["local", "sync"] as const) {
    const value = await linkedin.isolatedStorageKeys(area);
    expect(value.keys ?? [], `storage.${area}`).toEqual([]);
  }
  // Its page copy in storage.session stays readable: that is what the content script is for.
  expect(await linkedin.isolatedSessionReadable()).toBe("ok");
});
