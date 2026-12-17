import { expect, test } from "./fixtures";

test("the toolbar action opens settings", async ({ context, worker }) => {
  // Run the handler the background registered; Chrome exposes dispatch() on extension events.
  const opened = context.waitForEvent("page", {
    predicate: (p) => p.url().includes("options.html"),
  });
  await worker.dispatchActionClick();
  const page = await opened;
  await page.waitForLoadState();
  expect(page.url()).toMatch(/^chrome-extension:\/\/[a-p]{32}\/options\.html/);
});
