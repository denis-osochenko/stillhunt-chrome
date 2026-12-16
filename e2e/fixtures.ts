import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  chromium,
  test as base,
  type BrowserContext,
  type Page,
  type Worker,
} from "@playwright/test";

export const SEARCH_URL = "https://www.linkedin.com/jobs/search/";
const FIXTURE = path.resolve("test/fixtures/linkedin.html");

/** Built extension directory; EXTENSION_DIR points a run at another one (red check: an empty dir). */
const EXTENSION_DIR = path.resolve(
  process.env.EXTENSION_DIR ?? ".output/chrome-mv3",
);

interface Fixtures {
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
  /** A page on the stubbed LinkedIn results URL, console errors collected. */
  linkedin: { page: Page; errors: string[] };
}

export const test = base.extend<Fixtures>({
  context: async ({}, use) => {
    const userDataDir = mkdtempSync(path.join(tmpdir(), "stillhunt-e2e-"));
    const context = await chromium.launchPersistentContext(userDataDir, {
      channel: "chromium", // the new headless mode, which loads extensions
      args: [
        `--disable-extensions-except=${EXTENSION_DIR}`,
        `--load-extension=${EXTENSION_DIR}`,
      ],
    });
    const html = readFileSync(FIXTURE, "utf8");
    // Only the fixture is served; every other http(s) request is aborted, so nothing leaves the machine.
    await context.route(
      (url) => url.protocol === "http:" || url.protocol === "https:",
      (route) => {
        const url = new URL(route.request().url());
        if (
          url.origin + url.pathname === SEARCH_URL &&
          route.request().resourceType() === "document"
        )
          return route.fulfill({ contentType: "text/html", body: html });
        return route.abort();
      },
    );
    await use(context);
    await context.close();
    rmSync(userDataDir, { recursive: true, force: true });
  },
  serviceWorker: async ({ context }, use) => {
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent("serviceworker", { timeout: 10_000 }));
    await use(worker);
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },
  linkedin: async ({ context }, use) => {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    await page.goto(SEARCH_URL);
    await use({ page, errors });
  },
});

export const expect = test.expect;
