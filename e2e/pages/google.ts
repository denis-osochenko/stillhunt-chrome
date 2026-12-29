import type { BrowserContext, Route, Worker } from "@playwright/test";
import type { TrackerSnapshot } from "../../src/service/contract/snapshot";
import type { TrackerTables } from "../../src/tracker/parse";
import {
  createFakeSheetsApi,
  type FakeSheetsApi,
} from "../../test/fakes/sheets/api";
import type { FakeSheetsOptions } from "../../test/fakes/sheets/model";
import type { ExtensionWorker } from "./extension-worker";

/** storage.session key the identity stub reads, so one write signs out the worker and every page. */
const SIGNED_OUT = "e2e:signedOut";

export interface ConnectOptions extends FakeSheetsOptions {
  /** Stored as `sh:snapshot`; without it the extension's first load comes from the fake. */
  snapshot?: TrackerSnapshot;
}

/**
 * Replaces `chrome.identity`'s token calls. Runs inside the extension (worker and pages),
 * so it is serialized and must not use anything from this module's scope.
 */
function stubIdentity(signedOutKey: string): void {
  if (globalThis.location.protocol !== "chrome-extension:") return;
  type Identity = Record<string, unknown>;
  const scope = globalThis as unknown as {
    chrome: {
      identity?: Identity;
      storage: {
        session: { get(k: string): Promise<Record<string, unknown>> };
      };
    };
    browser?: { identity?: Identity };
  };
  const stub: Identity = {
    getAuthToken: async () => {
      const stored = await scope.chrome.storage.session.get(signedOutKey);
      if (stored[signedOutKey] === true)
        throw new Error("OAuth2 not granted or revoked.");
      return { token: "e2e-token" };
    },
    removeCachedAuthToken: async () => {},
    clearAllCachedAuthTokens: async () => {},
  };
  // The extension calls through `browser` where Chrome has that namespace, else `chrome`.
  for (const identity of [scope.chrome.identity, scope.browser?.identity])
    if (identity !== undefined) Object.assign(identity, stub);
}

/** True for the two Google APIs the extension reads and writes a tracker with. */
function isTrackerApi(url: URL): boolean {
  return (
    url.hostname === "sheets.googleapis.com" ||
    (url.hostname === "www.googleapis.com" &&
      url.pathname.startsWith("/drive/"))
  );
}

/**
 * Google for the built extension: the fake Sheets API answers its requests and
 * `chrome.identity` hands out a token. Until `connect`, requests are aborted as in any test.
 */
export class Google {
  private fake: FakeSheetsApi | undefined;
  private isOffline = false;
  private stopsWorker = false;
  /** Requests the fake could not answer (e.g. an unsupported request kind); the fixture fails the test on any. */
  readonly failures: string[] = [];

  private constructor(
    private readonly worker: ExtensionWorker,
    private readonly context: BrowserContext,
    private readonly serviceWorker: Worker,
  ) {}

  /** Installs the stand-in; call before any page of the test is opened. */
  static async install(
    context: BrowserContext,
    serviceWorker: Worker,
    worker: ExtensionWorker,
  ): Promise<Google> {
    const google = new Google(worker, context, serviceWorker);
    await serviceWorker.evaluate(stubIdentity, SIGNED_OUT);
    await context.addInitScript(stubIdentity, SIGNED_OUT);
    // Sees the service worker's requests too; takes precedence over the fixtures' abort-all route.
    await context.route(isTrackerApi, (route) => google.answer(route));
    return google;
  }

  /** The fake behind the connected tracker: read its tables, inject failures. */
  get api(): FakeSheetsApi {
    if (this.fake === undefined)
      throw new Error("google.connect() has not been called");
    return this.fake;
  }

  /** Answers requests, with no tracker connected yet: for a set-up that creates one. */
  start(): void {
    this.fake = createFakeSheetsApi({ main: [] });
  }

  /** Seeds a spreadsheet (id `fake-sheet-0`) and connects the extension to it. Once per test. */
  async connect(
    tables: TrackerTables,
    { snapshot, ...options }: ConnectOptions = {},
  ): Promise<void> {
    this.fake = createFakeSheetsApi(tables, options);
    await this.worker.connectTracker(
      {
        sheetId: this.fake.spreadsheetId,
        sheetName: options.title ?? "Job tracker",
      },
      snapshot,
    );
  }

  /** The connected spreadsheet is view-only: its first write is refused, as Google does. */
  viewOnly(): void {
    this.api.setCanEdit(this.api.spreadsheetId, false);
    this.api.failOn(":batchUpdate", 403);
  }

  /** From now on `getAuthToken` fails, in the worker and in every page. */
  async signOut(): Promise<void> {
    await this.worker.set("session", SIGNED_OUT, true);
  }

  /** The next batchUpdate is applied, and the extension's worker stops before it hears so. */
  stopWorkerAfterWrite(): void {
    this.stopsWorker = true;
  }

  /** While on, requests to Google fail as with no network. */
  offline(on: boolean): void {
    this.isOffline = on;
  }

  /** Stops the extension's worker as Chrome does with an idle one; the next message starts it again. */
  private async stopWorker(): Promise<void> {
    const page = this.context.pages().find((p) => !p.isClosed());
    if (page === undefined) throw new Error("no page to stop the worker from");
    const cdp = await this.context.newCDPSession(page);
    await cdp.send("ServiceWorker.enable");
    await cdp.send("ServiceWorker.stopAllWorkers");
    await cdp.detach();
    // Started again it has lost the stand-in; until that is back, the worker is signed out.
    await this.serviceWorker.evaluate(stubIdentity, SIGNED_OUT);
  }

  private async answer(route: Route): Promise<void> {
    if (this.isOffline) return route.abort("internetdisconnected");
    if (this.fake === undefined) return route.fallback();
    const request = route.request();
    const sent = await request.allHeaders();
    const headers = new Headers();
    for (const name of ["authorization", "content-type"]) {
      const value = sent[name];
      if (value !== undefined) headers.set(name, value);
    }
    const body = request.postData();
    try {
      const response = await this.fake.fetch(request.url(), {
        method: request.method(),
        headers,
        ...(body === null ? {} : { body }),
      });
      if (this.stopsWorker && request.url().endsWith(":batchUpdate")) {
        this.stopsWorker = false;
        await this.stopWorker();
        return;
      }
      await route.fulfill({
        status: response.status,
        contentType: "application/json",
        body: await response.text(),
      });
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      this.failures.push(`${request.method()} ${request.url()}: ${message}`);
      await route.fulfill({
        status: 400,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: 400, message } }),
      });
    }
  }
}
