import { expect, test } from "./fixtures";

test("the content script decorates a results page", async ({
  linkedin: { page, errors },
}) => {
  const refresh = page.locator(".sh-refresh");
  await expect(refresh).toBeVisible();
  // Viewed and Saved marks LinkedIn renders dim a card with no tracker at all (the fixture has 6 and 2).
  await expect
    .poll(() => page.locator(".sh-dim-strong").count())
    .toBeGreaterThanOrEqual(6);
  const container = page.locator(".sh-container");
  await expect(container).toHaveCount(1);
  const orders = await container.evaluate((list) =>
    [...list.children].map((c) => getComputedStyle(c).order),
  );
  expect(orders.some((o) => o !== "0")).toBe(true);
  expect(errors).toEqual([]);
});

test("install opens onboarding", async ({ context, extensionId }) => {
  const isOnboarding = (url: string): boolean =>
    url === `chrome-extension://${extensionId}/options.html?onboarding=1`;
  // The extension opens this tab itself on install; poll, since a new tab's URL settles after its event.
  const find = () => context.pages().find((p) => isOnboarding(p.url()));
  await expect.poll(find, { timeout: 10_000 }).toBeDefined();
  const page = find();
  if (!page) throw new Error("onboarding tab missing");
  await expect(
    page.getByRole("button", { name: "Sign in with Google" }),
  ).toBeVisible();
});

test("the toolbar action opens settings", async ({
  context,
  serviceWorker,
}) => {
  // Run the handler the background registered; Chrome exposes dispatch() on extension events.
  const opened = context.waitForEvent("page", {
    predicate: (p) => p.url().includes("options.html"),
  });
  await serviceWorker.evaluate(() =>
    (
      globalThis as unknown as {
        chrome: { action: { onClicked: { dispatch(): void } } };
      }
    ).chrome.action.onClicked.dispatch(),
  );
  const page = await opened;
  await page.waitForLoadState();
  expect(page.url()).toMatch(/^chrome-extension:\/\/[a-p]{32}\/options\.html/);
});

test("the page cannot see the tracker", async ({ linkedin: { page } }) => {
  await expect(page.locator(".sh-refresh")).toBeVisible();
  await expect(page.locator(".sh-reason").first()).toBeAttached();
  // Pill text lives in closed shadow roots, so it is not in the page's text.
  const text = await page.evaluate(() => document.body.innerText);
  expect(text).not.toMatch(/Viewed on LinkedIn|In tracker|Company in tracker/);
});

test("the content script's world cannot read the tracker storage", async ({
  linkedin: { page },
  serviceWorker,
  context,
}) => {
  await expect(page.locator(".sh-refresh")).toBeVisible();
  // The worker stamps sh:version after it tried to restrict storage, so it is written here once it ran.
  await expect
    .poll(() =>
      serviceWorker.evaluate(
        async () =>
          (
            await (
              globalThis as unknown as {
                chrome: {
                  storage: {
                    local: { get(k: string): Promise<Record<string, unknown>> };
                  };
                };
              }
            ).chrome.storage.local.get("sh:version")
          )["sh:version"],
      ),
    )
    .toBe(1);

  const cdp = await context.newCDPSession(page);
  const isolated = new Promise<number>((resolve) => {
    cdp.on("Runtime.executionContextCreated", (e) => {
      const c = e.context as {
        id: number;
        origin: string;
        auxData?: { type?: string };
      };
      if (
        c.auxData?.type === "isolated" &&
        c.origin.startsWith("chrome-extension://")
      )
        resolve(c.id);
    });
  });
  await cdp.send("Runtime.enable");
  const contextId = await isolated;

  // The extension's own content script runs in this world; tracker storage must not answer there.
  for (const area of ["local", "sync"]) {
    const { result } = await cdp.send("Runtime.evaluate", {
      contextId,
      awaitPromise: true,
      returnByValue: true,
      expression: `chrome.storage.${area}.get(null).then(
        (v) => ({ keys: Object.keys(v) }),
        (e) => ({ error: String(e) }),
      )`,
    });
    const value = result.value as { keys?: string[]; error?: string };
    expect(value.keys ?? [], `storage.${area}`).toEqual([]);
  }
  // Its page copy in storage.session stays readable: that is what the content script is for.
  const { result } = await cdp.send("Runtime.evaluate", {
    contextId,
    awaitPromise: true,
    returnByValue: true,
    expression: `chrome.storage.session.get(null).then(() => "ok", (e) => String(e))`,
  });
  expect(result.value).toBe("ok");
});
