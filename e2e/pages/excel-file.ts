// A tracker file for the e2e tests (excel LLD §9.2): the two picker functions
// answer with a file of the origin private file system, access can be taken
// away, and the test reads and changes the file through the worker.
import {
  expect,
  type BrowserContext,
  type Page,
  type Worker,
} from "@playwright/test";
import { ExcelBackend } from "../../src/backends/excel-file/backend";
import { readDocument } from "../../src/backends/excel-file/document";
import { FileStore } from "../../src/backends/excel-file/file-store";
import { newWorkbook } from "../../src/backends/excel-file/template";
import { openWorkbook } from "../../src/backends/ooxml/workbook";
import { serialToLocalDate } from "../../src/tracker/dates";
import type { StatusMode } from "../../src/tracker/types";
import { FakeFileHandle } from "../../test/fakes/excel/file-handle";

/** What this file uses of the extension API: e2e code has no chrome types. */
interface ExtensionApi {
  storage?: {
    local: {
      get(key: string): Promise<Record<string, unknown>>;
      set(items: Record<string, unknown>): Promise<void>;
    };
  };
  identity?: { getAuthToken(details: object): Promise<unknown> };
}
declare const chrome: Required<Pick<ExtensionApi, "storage">>;

export const FILE = "Job tracker.xlsx";

export interface Job {
  company: string;
  title?: string;
  status?: string;
  addedOn?: string;
  notes?: string;
}

/** A tracker file with these jobs, built by the backend itself. */
export async function trackerFile(
  jobs: Job[] = [],
  mode: StatusMode = "history",
): Promise<Uint8Array> {
  const file = new FakeFileHandle(FILE, await newWorkbook(mode));
  const backend = new ExcelBackend(
    new FileStore(async () => file.asHandle(), FILE),
  );
  for (const job of jobs) await backend.insertRow({ title: "Dev", ...job });
  return file.bytes;
}

const DATES = ["Added on", "Updated on"];

/** The main tab as header-keyed rows, in file order; date serials as dates. */
export async function rowsOf(
  bytes: Uint8Array,
): Promise<Record<string, string>[]> {
  const { doc } = readDocument(await openWorkbook(bytes));
  const [header = [], ...rows] = doc.tables.main;
  return rows.map((r) =>
    Object.fromEntries(
      header.map((h, i) => {
        const name = String(h ?? "");
        const cell = r[i];
        return [
          name,
          DATES.includes(name) && typeof cell === "number"
            ? serialToLocalDate(cell)
            : String(cell ?? ""),
        ];
      }),
    ),
  );
}

/**
 * Runs in every extension page and in the worker: the file API's permission
 * answers come from storage, and each Google token request is recorded.
 */
function patch(): void {
  const g = globalThis as unknown as {
    chrome?: ExtensionApi;
    FileSystemHandle?: { prototype: object };
  };
  const api = g.chrome;
  if (!api?.storage || !g.FileSystemHandle) return;
  const { local } = api.storage;
  const get = async (key: string) => (await local.get(key))[key] as unknown;
  Object.assign(g.FileSystemHandle.prototype, {
    async queryPermission() {
      return (await get("e2e:access")) === "withdrawn" ? "prompt" : "granted";
    },
    async requestPermission() {
      if ((await get("e2e:answer")) === "refuse") return "denied";
      await local.set({ "e2e:access": "granted" });
      return "granted";
    },
  });
  if (api.identity) {
    const real = api.identity.getAuthToken.bind(api.identity);
    Object.assign(api.identity, {
      async getAuthToken(details: object) {
        const seen = ((await get("e2e:google")) as string[] | undefined) ?? [];
        await local.set({ "e2e:google": [...seen, "token"] });
        return real(details);
      },
    });
  }
}

/** The dialogs, in pages only. */
function pickers(): void {
  const api = (globalThis as unknown as { chrome?: ExtensionApi }).chrome;
  if (!api?.storage) return;
  const { local } = api.storage;
  const answer = async (key: string, fallback?: string): Promise<string> => {
    const value = (await local.get(key))[key] as string | undefined;
    const name = value ?? fallback;
    if (!name || name === "close")
      throw new DOMException("The dialog was closed", "AbortError");
    return name;
  };
  const file = async (name: string, create: boolean) =>
    (await navigator.storage.getDirectory()).getFileHandle(name, { create });
  Object.assign(window, {
    async showSaveFilePicker(options: { suggestedName: string }) {
      const handle = await file(
        await answer("e2e:save", options.suggestedName),
        true,
      );
      await (await handle.createWritable()).close(); // the real dialog empties it
      return handle;
    },
    async showOpenFilePicker() {
      return [await file(await answer("e2e:open"), false)];
    },
  });
}

export class ExcelFile {
  /** Requests that left the extension, from pages and the worker. */
  private requests: string[] = [];

  constructor(
    private readonly context: BrowserContext,
    private readonly worker: Worker,
    private readonly extensionId: string,
  ) {}

  async install(): Promise<void> {
    this.context.on("request", (r) => this.requests.push(r.url()));
    await this.context.addInitScript(patch);
    await this.context.addInitScript(pickers);
    await this.worker.evaluate(patch);
    await this.worker.evaluate(() => {
      const g = globalThis as unknown as { e2eUrls: string[] };
      g.e2eUrls = [];
      const real = globalThis.fetch.bind(globalThis);
      globalThis.fetch = (input, init) => {
        g.e2eUrls.push(input instanceof Request ? input.url : String(input));
        return real(input, init);
      };
    });
  }

  async url(path: string): Promise<string> {
    return `chrome-extension://${this.extensionId}/${path}`;
  }

  async page(path: string): Promise<Page> {
    const page = await this.context.newPage();
    await page.goto(await this.url(path));
    return page;
  }

  async set(values: Record<string, unknown>): Promise<void> {
    await this.worker.evaluate((v) => chrome.storage.local.set(v), values);
  }

  async write(bytes: Uint8Array, name = FILE): Promise<void> {
    await this.worker.evaluate(
      async ({ name, data }) => {
        const dir = await navigator.storage.getDirectory();
        const handle = await dir.getFileHandle(name, { create: true });
        const writable = await handle.createWritable();
        await writable.write(
          Uint8Array.from(atob(data), (c) => c.charCodeAt(0)),
        );
        await writable.close();
      },
      { name, data: Buffer.from(bytes).toString("base64") },
    );
  }

  async read(name = FILE): Promise<Uint8Array> {
    const data = await this.worker.evaluate(async (name) => {
      const dir = await navigator.storage.getDirectory();
      const handle = await dir.getFileHandle(name);
      // A save that lands between the two steps makes the read fail.
      const load = async () =>
        new Uint8Array(await (await handle.getFile()).arrayBuffer());
      const bytes = await load().catch(load);
      let text = "";
      for (const b of bytes) text += String.fromCharCode(b);
      return btoa(text);
    }, name);
    return new Uint8Array(Buffer.from(data, "base64"));
  }

  async modified(name = FILE): Promise<number> {
    return this.worker.evaluate(async (name) => {
      const dir = await navigator.storage.getDirectory();
      return (await (await dir.getFileHandle(name)).getFile()).lastModified;
    }, name);
  }

  async remove(name = FILE): Promise<void> {
    await this.worker.evaluate(async (name) => {
      await (await navigator.storage.getDirectory()).removeEntry(name);
    }, name);
  }

  rows = async (name = FILE) => rowsOf(await this.read(name));

  /** Set-up through the Excel card to the storage's "Create or open". */
  async setUp(): Promise<Page> {
    const page = await this.page("options.html?onboarding=1");
    await page.getByRole("button", { name: /^Excel file/ }).click();
    return page;
  }

  /** Puts the file there and connects it the way a user does; ends on the board. */
  async connect(bytes: Uint8Array, name = FILE): Promise<Page> {
    await this.write(bytes, name);
    await this.set({ "e2e:open": name });
    const page = await this.setUp();
    await page
      .getByRole("button", { name: "Open an existing tracker" })
      .click();
    await finishSetUp(page);
    return page;
  }

  /** M14: nothing asked Google for anything. */
  async expectNoGoogle(): Promise<void> {
    const fetched = await this.worker.evaluate(
      () => (globalThis as unknown as { e2eUrls?: string[] }).e2eUrls ?? [],
    );
    const google = [...this.requests, ...fetched].filter((u) =>
      /google|gstatic/i.test(new URL(u).host),
    );
    expect(google).toEqual([]);
    const tokens = await this.worker.evaluate(
      async () => (await chrome.storage.local.get("e2e:google"))["e2e:google"],
    );
    expect(tokens).toBeUndefined();
  }
}

/** From the job-sites step to the board. */
export async function finishSetUp(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("button", { name: "Open board" }).click();
  await expect(page.getByRole("main", { name: "Board" })).toBeVisible();
}
