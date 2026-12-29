import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  chromium,
  expect as baseExpect,
  test as base,
  type BrowserContext,
  type Worker,
} from "@playwright/test";
import { FakeGoogle } from "./fake-google";
import { ExtensionWorker } from "./pages/extension-worker";
import { AppTabs } from "./pages/app-tabs";
import { BoardPage } from "./pages/board.page";
import { DetailsPage } from "./pages/details.page";
import { LinkedInJobsPage, SEARCH_URL } from "./pages/linkedin-jobs.page";
import { ONBOARDING_PATH, OnboardingPage } from "./pages/onboarding.page";
import { OptionsPage } from "./pages/options.page";
import { PopupPage } from "./pages/popup.page";

const FIXTURE = path.resolve("test/fixtures/linkedin/default.html");

/** Built extension directory; EXTENSION_DIR points a run at another one (red check: an empty dir). */
const EXTENSION_DIR = path.resolve(
  process.env.EXTENSION_DIR ?? ".output/chrome-mv3",
);

interface Fixtures {
  context: BrowserContext;
  serviceWorker: Worker;
  extensionId: string;
  /** Storage reads and background actions, through the service worker. */
  worker: ExtensionWorker;
  /** The stand-in for Google, answering the worker's requests; a test that asks for it gets a token too. */
  google: FakeGoogle;
  /** The My details section of Settings, on a fresh page (not opened yet). */
  details: DetailsPage;
  /** A page for the stubbed LinkedIn results URL (not opened yet), console errors collected. */
  linkedin: LinkedInJobsPage;
  /** The onboarding view, on a fresh page (not opened yet). */
  onboarding: OnboardingPage;
  /** The extension's app tabs: count, close, await a new one. */
  appTabs: AppTabs;
  /** The board view, on a fresh page (not opened yet). */
  board: BoardPage;
  /** The options page, on a fresh page (not opened yet). */
  options: OptionsPage;
  /** The toolbar popup, on a fresh page (not opened yet). */
  popup: PopupPage;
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
    // Install opens the onboarding tab in the one window, as the active tab. Wait for it, so every page a
    // test opens comes later and takes the front; a background tab gets throttled frames (rAF at 1 Hz).
    await baseExpect
      .poll(
        () => context.pages().some((p) => p.url().endsWith(ONBOARDING_PATH)),
        {
          timeout: 10_000,
        },
      )
      .toBe(true);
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
  worker: async ({ serviceWorker }, use) => {
    await use(new ExtensionWorker(serviceWorker));
  },
  google: async ({ context, serviceWorker }, use) => {
    const google = new FakeGoogle();
    await google.install(context, serviceWorker);
    await use(google);
    expect(google.problems, "requests the stand-in does not know").toEqual([]);
  },
  details: async ({ context, extensionId }, use) => {
    await use(new DetailsPage(await context.newPage(), extensionId));
  },
  linkedin: async ({ context }, use) => {
    const page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("console", (m) => {
      if (m.type() === "error") errors.push(m.text());
    });
    // Not opened yet: a test seeds the tracker first, so the page's startup load sees it.
    await use(new LinkedInJobsPage(page, errors));
  },
  onboarding: async ({ context, extensionId }, use) => {
    await use(new OnboardingPage(await context.newPage(), extensionId));
  },
  appTabs: async ({ context, extensionId }, use) => {
    await use(new AppTabs(context, extensionId));
  },
  board: async ({ context, extensionId }, use) => {
    await use(new BoardPage(await context.newPage(), extensionId));
  },
  options: async ({ context, extensionId }, use) => {
    await use(new OptionsPage(await context.newPage(), extensionId));
  },
  popup: async ({ context, extensionId }, use) => {
    await use(new PopupPage(await context.newPage(), extensionId));
  },
});

export const expect = test.expect;
