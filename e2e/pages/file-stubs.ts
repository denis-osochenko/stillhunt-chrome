/**
 * excel LLD §12.6: the browser with its file dialogs and permission question
 * stood in for. The dialogs hand out files of the origin's private file system;
 * the answer to the permission question is a key in storage.local, which pages
 * and the worker both see. Anything that reaches for Google is recorded.
 */
import path from "node:path";
import {
  chromium,
  expect,
  type BrowserContext,
  type Page,
} from "@playwright/test";

const EXTENSION_DIR = path.resolve(
  process.env.EXTENSION_DIR ?? ".output/chrome-mv3",
);
const ACCESS_KEY = "e2e:access";
export const PICKED = "E2E jobs.xlsx";

/** Runs inside pages and the worker alike. */
function patchPermission(key: string): void {
  const scope = globalThis as unknown as {
    chrome: {
      storage: {
        local: {
          get(k: string): Promise<Record<string, unknown>>;
          set(v: Record<string, unknown>): Promise<void>;
        };
      };
    };
    FileSystemHandle: { prototype: Record<string, unknown> };
  };
  const { local } = scope.chrome.storage;
  const proto = scope.FileSystemHandle.prototype;
  proto["queryPermission"] = async () =>
    (await local.get(key))[key] === false ? "prompt" : "granted";
  proto["requestPermission"] = async () => {
    await local.set({ [key]: true });
    return "granted";
  };
}

function patchDialogs(name: string): void {
  const file = async (wanted: string) =>
    (await navigator.storage.getDirectory()).getFileHandle(wanted, {
      create: true,
    });
  Object.assign(globalThis, {
    showSaveFilePicker: () => file(name),
    showOpenFilePicker: async () => [await file(name)],
  });
}

export interface ExcelSession {
  context: BrowserContext;
  /** Opens an extension page in a new tab. */
  open(page: string): Promise<Page>;
  /** Makes Chrome's permission for the file lapse. */
  withdrawAccess(): Promise<void>;
  /** Every request and token call that went to Google. */
  googleCalls(): Promise<string[]>;
}

export async function launchExcel(userDataDir: string): Promise<ExcelSession> {
  const context = await chromium.launchPersistentContext(userDataDir, {
    channel: "chromium",
    args: [
      `--disable-extensions-except=${EXTENSION_DIR}`,
      `--load-extension=${EXTENSION_DIR}`,
    ],
  });
  const seen: string[] = [];
  // Nothing leaves the machine, and anything that tries is remembered.
  await context.route(
    (url) => url.protocol === "http:" || url.protocol === "https:",
    (route) => {
      seen.push(route.request().url());
      return route.abort();
    },
  );
  const worker =
    context.serviceWorkers()[0] ??
    (await context.waitForEvent("serviceworker", { timeout: 10_000 }));
  await worker.evaluate(patchPermission, ACCESS_KEY);
  await worker.evaluate(() => {
    const scope = globalThis as unknown as {
      e2eCalls: string[];
      chrome: { identity: { getAuthToken: (o: unknown) => Promise<unknown> } };
    };
    scope.e2eCalls = [];
    const fetched = globalThis.fetch.bind(globalThis);
    globalThis.fetch = (input, init) => {
      const url = input instanceof Request ? input.url : String(input);
      if (/^https?:/.test(url)) scope.e2eCalls.push(url);
      return fetched(input, init);
    };
    scope.chrome.identity.getAuthToken = () => {
      scope.e2eCalls.push("getAuthToken");
      return Promise.reject(new Error("no Google here"));
    };
  });
  await context.addInitScript(patchPermission, ACCESS_KEY);
  await context.addInitScript(patchDialogs, PICKED);
  const id = new URL(worker.url()).host;

  return {
    context,
    async open(target) {
      const page = await context.newPage();
      await page.goto(`chrome-extension://${id}/${target}`);
      return page;
    },
    async withdrawAccess() {
      await worker.evaluate(async (key) => {
        const { local } = (
          globalThis as unknown as {
            chrome: {
              storage: {
                local: { set(v: Record<string, unknown>): Promise<void> };
              };
            };
          }
        ).chrome.storage;
        await local.set({ [key]: false });
      }, ACCESS_KEY);
    },
    async googleCalls() {
      const inWorker = await worker.evaluate(
        () => (globalThis as unknown as { e2eCalls: string[] }).e2eCalls,
      );
      return [...seen, ...inWorker].filter((u) =>
        /google|getAuthToken/i.test(u),
      );
    },
  };
}

/** The bytes of the tracker file, read through a page of the extension. */
export async function readPicked(page: Page): Promise<Uint8Array> {
  const bytes = await page.evaluate(async (name) => {
    const root = await navigator.storage.getDirectory();
    const file = await (await root.getFileHandle(name)).getFile();
    return Array.from(new Uint8Array(await file.arrayBuffer()));
  }, PICKED);
  expect(bytes.length).toBeGreaterThan(0);
  return Uint8Array.from(bytes);
}

/** Saves over the tracker file, as another program would. */
export async function writePicked(
  page: Page,
  bytes: Uint8Array,
): Promise<void> {
  await page.evaluate(
    async ({ name, data }) => {
      const root = await navigator.storage.getDirectory();
      const handle = await root.getFileHandle(name, { create: true });
      const writable = await handle.createWritable();
      await writable.write(Uint8Array.from(data));
      await writable.close();
    },
    { name: PICKED, data: Array.from(bytes) },
  );
}
