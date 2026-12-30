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
import { ExtensionWorker } from "./pages/extension-worker";
import { AppTabs } from "./pages/app-tabs";
import { BoardPage } from "./pages/board.page";
import { ExcelFiles } from "./pages/excel-file";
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
  /** The profile folder of the test's browser. */
  profile: string;
  context: BrowserContext;
  /** Every http(s) address anything in the browser asked for, and every Google sign-in call. */
  requests: string[];
  /** Tracker files behind replaced file dialogs; ask for it before a page is opened. */
  files: ExcelFiles;
  serviceWorker: Worker;
  extensionId: string;
  /** Storage reads and background actions, through the service worker. */
  worker: ExtensionWorker;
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

/** A browser with the extension; the same profile folder again is the same user after a restart. */
export async function launch(
  profile: string,
  requests: string[] = [],
): Promise<BrowserContext> {
  const context = await chromium.launchPersistentContext(profile, {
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
      requests.push(route.request().url());
      const url = new URL(route.request().url());
      if (
        url.origin + url.pathname === SEARCH_URL &&
        route.request().resourceType() === "document"
      )
        return route.fulfill({ contentType: "text/html", body: html });
      return route.abort();
    },
  );
  return context;
}

export async function workerOf(context: BrowserContext): Promise<Worker> {
  return (
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker", { timeout: 10_000 }))
  );
}

export const test = base.extend<Fixtures>({
  profile: async ({}, use) => {
    const dir = mkdtempSync(path.join(tmpdir(), "stillhunt-e2e-"));
    await use(dir);
    rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  },
  requests: async ({}, use) => {
    await use([]);
  },
  context: async ({ profile, requests }, use) => {
    const context = await launch(profile, requests);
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
  },
  serviceWorker: async ({ context }, use) => {
    await use(await workerOf(context));
  },
  extensionId: async ({ serviceWorker }, use) => {
    await use(new URL(serviceWorker.url()).host);
  },
  worker: async ({ serviceWorker }, use) => {
    await use(new ExtensionWorker(serviceWorker));
  },
  files: async ({ context, extensionId, serviceWorker, requests }, use) => {
    // The worker's own calls: a route does not see all of them.
    await serviceWorker.evaluate(() => {
      const g = globalThis as unknown as {
        __calls: string[];
        fetch: typeof fetch;
        chrome: { identity: Record<string, unknown> };
      };
      g.__calls = [];
      const real = g.fetch;
      g.fetch = (input, init) => {
        g.__calls.push(String(input instanceof Request ? input.url : input));
        return real(input, init);
      };
      g.chrome.identity["getAuthToken"] = () => {
        g.__calls.push("identity.getAuthToken");
        return Promise.reject(new Error("no Google in this test"));
      };
    });
    await context.exposeFunction("__called", (name: string) => {
      requests.push(name);
    });
    await context.addInitScript(() => {
      const w = window as unknown as {
        __called(name: string): void;
        chrome?: { identity?: Record<string, unknown> };
      };
      if (w.chrome?.identity)
        w.chrome.identity["getAuthToken"] = () => {
          w.__called("identity.getAuthToken");
          return Promise.reject(new Error("no Google in this test"));
        };
    });
    await use(
      await ExcelFiles.install(context, extensionId, () => serviceWorker),
    );
    // A test that restarts the browser has closed this one.
    const calls = await serviceWorker
      // A worker started again in the middle of the test has no list.
      .evaluate(
        () => (globalThis as unknown as { __calls?: string[] }).__calls ?? [],
      )
      .catch(() => []);
    // Here and not in the specs' afterEach, which runs before this: a file tracker talks to nobody (M14).
    baseExpect([...requests, ...calls]).toEqual([]);
  },
  linkedin: async ({ context, worker }, use) => {
    // The worker registers the content script after it starts, and a page opened earlier never gets it.
    // The flag is written after the registration.
    await baseExpect
      .poll(() => worker.storageGet("session", "sh:siteOn"), {
        message: "the LinkedIn content script is registered",
        timeout: 10_000,
      })
      .toMatchObject({ linkedin: true });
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
