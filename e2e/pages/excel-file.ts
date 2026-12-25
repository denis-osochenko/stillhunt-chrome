import {
  expect,
  type BrowserContext,
  type Page,
  type Worker,
} from "@playwright/test";
import { BoardPage } from "./board.page";
import type { OnboardingPage } from "./onboarding.page";
import { workbookParts, zipOf } from "@@/test/helpers/xlsx";
import { Book } from "./xlsx-book";

/**
 * What the next save or open dialog answers: `closed` is the user closing the dialog; otherwise the
 * file of that name in the extension's private file system. Unset `name` on a save uses the suggested name.
 */
export interface PickerAnswer {
  closed?: boolean;
  name?: string;
}

/** Chrome's permission for the picked file: the answer of queryPermission, and of requestPermission in the page. */
export type Access = "granted" | "prompt" | "denied";

/**
 * Runs in every page of the context, before its scripts (see `ExcelFile.install`). Replaces the two file
 * dialogs with the extension's private file system, and the file permission and identity calls with
 * flags the test sets (stored in the extension's localStorage, which all its pages share).
 */
function pageScript(): void {
  const g = globalThis as unknown as {
    FileSystemFileHandle: { prototype: Record<string, unknown> };
    chrome?: { identity?: { getAuthToken: (...a: unknown[]) => unknown } };
  };
  const flag = (k: string) => localStorage.getItem(k);

  async function pick(kind: "save" | "open", suggested?: string) {
    if (suggested !== undefined)
      localStorage.setItem("e2e-suggested", suggested);
    const answer = JSON.parse(flag("e2e-picker") ?? "{}") as {
      closed?: boolean;
      name?: string;
    };
    if (answer.closed) throw new DOMException("", "AbortError");
    const dir = await navigator.storage.getDirectory();
    const name = answer.name ?? suggested ?? "";
    const handle = await dir.getFileHandle(name, { create: kind === "save" });
    return kind === "save" ? handle : [handle];
  }
  Object.assign(globalThis, {
    showSaveFilePicker: (o: { suggestedName: string }) =>
      pick("save", o.suggestedName),
    showOpenFilePicker: () => pick("open"),
  });

  const proto = g.FileSystemFileHandle.prototype as {
    queryPermission: (o: unknown) => Promise<string>;
    requestPermission: (o: unknown) => Promise<string>;
  };
  const query = proto.queryPermission;
  proto.queryPermission = function (this: unknown, o: unknown) {
    const access = flag("e2e-access");
    return access === null ? query.call(this, o) : Promise.resolve(access);
  };
  proto.requestPermission = function () {
    const answer = flag("e2e-request") ?? "granted";
    if (answer === "granted") localStorage.setItem("e2e-access", "granted");
    return Promise.resolve(answer);
  };

  // Counts the identity calls of the page; a Google request would start with one.
  const identity = g.chrome?.identity;
  if (identity) {
    const getAuthToken = identity.getAuthToken;
    identity.getAuthToken = (...args: unknown[]) => {
      localStorage.setItem(
        "e2e-auth",
        String(Number(flag("e2e-auth") ?? "0") + 1),
      );
      return getAuthToken.apply(identity, args);
    };
  }
}

/** Runs once in the service worker (`ExcelFile.install`): the same permission and identity patches. */
function workerScript(): void {
  const g = globalThis as unknown as {
    __e2eAccess?: string;
    __e2eAuth?: number;
    FileSystemFileHandle: { prototype: Record<string, unknown> };
    chrome?: { identity?: { getAuthToken: (...a: unknown[]) => unknown } };
  };
  const proto = g.FileSystemFileHandle.prototype as {
    queryPermission: (o: unknown) => Promise<string>;
    __e2eQuery?: boolean;
  };
  if (!proto.__e2eQuery) {
    proto.__e2eQuery = true;
    const query = proto.queryPermission;
    proto.queryPermission = function (this: unknown, o: unknown) {
      return g.__e2eAccess === undefined
        ? query.call(this, o)
        : Promise.resolve(g.__e2eAccess);
    };
  }
  g.__e2eAuth ??= 0;
  const identity = g.chrome?.identity as
    | (Record<string, unknown> & {
        getAuthToken: (...a: unknown[]) => unknown;
      })
    | undefined;
  if (identity && !(identity.getAuthToken as { __e2e?: boolean }).__e2e) {
    const getAuthToken = identity.getAuthToken;
    const counted = (...args: unknown[]) => {
      g.__e2eAuth = (g.__e2eAuth ?? 0) + 1;
      return getAuthToken.apply(identity, args);
    };
    (counted as { __e2e?: boolean }).__e2e = true;
    identity.getAuthToken = counted;
  }
}

/**
 * The Excel tracker's file. The file is a real file of the extension's origin private file system (OPFS):
 * extension pages and the service worker reach it, and the handles the pickers return are stored in
 * IndexedDB like real ones. The test reads and changes the bytes in Node.
 */
export class ExcelFile {
  constructor(private readonly worker: Worker) {}

  /**
   * Installs the dialog, permission and identity replacements in every page of the context and in the
   * service worker. Call it before the page under test navigates.
   */
  static async install(
    context: BrowserContext,
    worker: Worker,
  ): Promise<ExcelFile> {
    await context.addInitScript(pageScript);
    await worker.evaluate(workerScript);
    return new ExcelFile(worker);
  }

  /** Sets what the next dialog answers. Runs in an extension page: its localStorage is shared. */
  static async answerPicker(page: Page, answer: PickerAnswer): Promise<void> {
    await page.evaluate(
      (a) => localStorage.setItem("e2e-picker", JSON.stringify(a)),
      answer,
    );
  }

  /** The name a save dialog was asked to suggest, most recent first. */
  static suggestedName(page: Page): Promise<string | null> {
    return page.evaluate(() => localStorage.getItem("e2e-suggested"));
  }

  /** How many identity calls the page has made (a Google request starts with one). */
  static identityCalls(page: Page): Promise<number> {
    return page.evaluate(() => Number(localStorage.getItem("e2e-auth") ?? "0"));
  }

  /** The permission the page's flags say the file has. */
  static accessOf(page: Page): Promise<string | null> {
    return page.evaluate(() => localStorage.getItem("e2e-access"));
  }

  /** What the page's requestPermission answers: "denied" refuses the Chrome question. */
  static async answerRequest(page: Page, answer: Access): Promise<void> {
    await page.evaluate((a) => localStorage.setItem("e2e-request", a), answer);
  }

  /**
   * Sets the file's permission in the page (through its flags) and in the service worker. Chrome keeps
   * one permission per file, so both change together.
   */
  async setAccess(page: Page, access: Access): Promise<void> {
    await page.evaluate((a) => localStorage.setItem("e2e-access", a), access);
    await this.setWorkerAccess(access);
  }

  /** Sets the permission the service worker sees; a worker that restarted loses it, so re-apply. */
  async setWorkerAccess(access: Access): Promise<void> {
    await this.worker.evaluate((a) => {
      (globalThis as unknown as { __e2eAccess?: string }).__e2eAccess = a;
    }, access);
  }

  /** Identity calls the service worker has made. */
  async workerIdentityCalls(): Promise<number> {
    return this.worker.evaluate(
      () => (globalThis as unknown as { __e2eAuth?: number }).__e2eAuth ?? 0,
    );
  }

  /** Puts bytes into the file of this name, replacing it. */
  async put(name: string, bytes: Uint8Array): Promise<void> {
    await this.worker.evaluate(
      async (args: { name: string; base64: string }) => {
        const bin = atob(args.base64);
        const data = Uint8Array.from(bin, (c) => c.charCodeAt(0));
        const dir = await navigator.storage.getDirectory();
        const handle = await dir.getFileHandle(args.name, { create: true });
        const writable = await handle.createWritable();
        await writable.write(data);
        await writable.close();
      },
      { name, base64: Buffer.from(bytes).toString("base64") },
    );
  }

  /**
   * The bytes of the file, or null when it is not there. While the product writes the file Chrome locks it
   * and a read fails with NotReadableError; that is retried a few times, as the write ends soon.
   */
  async read(name: string): Promise<Uint8Array | null> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.readOnce(name);
      } catch (e) {
        if (attempt >= 50 || !String(e).includes("NotReadableError")) throw e;
        await new Promise((r) => setTimeout(r, 100));
      }
    }
  }

  private async readOnce(name: string): Promise<Uint8Array | null> {
    const base64 = await this.worker.evaluate(async (fileName: string) => {
      const dir = await navigator.storage.getDirectory();
      let handle: FileSystemFileHandle;
      try {
        handle = await dir.getFileHandle(fileName);
      } catch {
        return null;
      }
      const bytes = new Uint8Array(
        await (await handle.getFile()).arrayBuffer(),
      );
      let bin = "";
      for (let i = 0; i < bytes.length; i += 0x8000)
        bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
      return btoa(bin);
    }, name);
    return base64 === null
      ? null
      : new Uint8Array(Buffer.from(base64, "base64"));
  }

  /** The file as a book. */
  async book(name: string): Promise<Book> {
    const bytes = await this.read(name);
    if (bytes === null) throw new Error(`no file named ${name}`);
    return Book.of(bytes);
  }

  /** Changes the file as another program would: read the bytes, edit them in Node, write them back. */
  async change(name: string, edit: (book: Book) => void): Promise<void> {
    const book = await this.book(name);
    edit(book);
    await this.put(name, await book.bytes());
  }

  /** Removes the file from the extension's file system. */
  async remove(name: string): Promise<void> {
    await this.worker.evaluate(async (fileName: string) => {
      const dir = await navigator.storage.getDirectory();
      await dir.removeEntry(fileName);
    }, name);
  }
}

/** Records every http(s) request the context makes from now on; an Excel tracker must make none. */
export function watchWeb(context: BrowserContext): string[] {
  const urls: string[] = [];
  context.on("request", (r) => {
    if (/^https?:/.test(r.url())) urls.push(r.url());
  });
  return urls;
}

/** The job rows of a tracker: the header, then one row per job, as the test wrote them. */
export async function trackerBytes(rows: string[][]): Promise<Uint8Array> {
  return zipOf(
    workbookParts({
      sheets: [{ title: "Tracker", rows: [HEADER, ...rows] }],
    }),
  );
}

export const HEADER = [
  "Company",
  "Title",
  "Link",
  "Status",
  "Added on",
  "Updated on",
  "Salary",
  "Notes",
];

/** The row (1-based) of the job with this company in a tab, or 0. */
export function rowOf(book: Book, company: string, tab = "Tracker"): number {
  const i = book.rows(tab).findIndex((row) => row[0] === company);
  return i < 0 ? 0 : i + 1;
}

/** The current Status of each company in the tracker tab. */
export function statusesIn(book: Book): Record<string, string> {
  const out: Record<string, string> = {};
  // A history cell lists the labels in order ("Saved, Applied"): the last one is the current status.
  for (const row of book.rows().slice(1))
    out[row[0] ?? ""] = (row[3] ?? "").split(",").pop()?.trim() ?? "";
  return out;
}

/** The default file name of a new tracker, "Job tracker YYYY-MM.xlsx" for this month. */
export function defaultFileName(): string {
  const d = new Date();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  return `Job tracker ${d.getFullYear()}-${month}.xlsx`;
}

/**
 * Done's Open board: set-up hands over in the same tab (it moves to `#board`), so the board is that page.
 */
export async function openBoard(
  onboarding: OnboardingPage,
): Promise<BoardPage> {
  const page = onboarding.browserPage;
  await onboarding.openBoardButton.click();
  await expect.poll(() => page.url()).toContain("#board");
  return new BoardPage(page, new URL(page.url()).host);
}

/**
 * Sets up a new Excel tracker through set-up: the storage choice, the new-file form with the picker's
 * default name, the job sites step, then Open board. Returns the board.
 */
export async function setUpNewTracker(
  onboarding: OnboardingPage,
  mode: "history" | "single" = "history",
): Promise<BoardPage> {
  await onboarding.open();
  await onboarding.chooseExcel();
  await onboarding.chooseCreate();
  await onboarding.statusMode(mode);
  await ExcelFile.answerPicker(onboarding.browserPage, {});
  await onboarding.chooseWhereToSave.click();
  await expect(onboarding.heading).toHaveText("Show your tracker on job sites");
  await onboarding.continueButton.click();
  await expect(onboarding.heading).toHaveText("All set");
  return openBoard(onboarding);
}
