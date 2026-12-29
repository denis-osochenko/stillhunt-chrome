/**
 * The Excel tracker's side of a test (Excel storage PRD §14.3): the pickers return files of the
 * browser's private file system, which the extension's pages and worker share, and permission is
 * whatever the test says. Everything else is the built extension.
 */
import path from "node:path";
import type { BrowserContext, Page, Worker } from "@playwright/test";
import { createServer } from "vite";

/** A file of the private file system that tells the replaced browser functions what to do. */
const CONTROL = "e2e-control.json";

export interface Control {
  /** What `queryPermission` answers; granted when unset. */
  access?: PermissionState;
  /** What the user answers when asked for access; granted when unset. */
  answer?: PermissionState;
  /** The file the open dialog returns; the dialog is closed when unset. */
  open?: string | null;
  /** The save dialog: null closes it; unset saves under the proposed name. */
  save?: null;
  /** Another program holds the file: it cannot be written. */
  busy?: boolean;
  /** Milliseconds every write takes. */
  slow?: number;
}

/**
 * Runs in every extension page and in the worker, so it must not use anything from outside.
 * A page with `e2eBlind` set gets no answer from `queryPermission`, so its file watch sees nothing.
 */
function replaceFileFunctions(controlName: string): void {
  if (location.protocol !== "chrome-extension:") return;
  const g = globalThis as unknown as Record<string, unknown>;
  const root = () => navigator.storage.getDirectory();
  const control = async (): Promise<Control> => {
    try {
      const h = await (await root()).getFileHandle(controlName);
      return JSON.parse(await (await h.getFile()).text()) as Control;
    } catch {
      return {};
    }
  };
  const createWritable = FileSystemFileHandle.prototype.createWritable;
  const put = async (c: Control): Promise<void> => {
    const h = await (await root()).getFileHandle(controlName, { create: true });
    const w = await createWritable.call(h);
    await w.write(JSON.stringify(c));
    await w.close();
  };

  const handle = FileSystemHandle.prototype as unknown as Record<
    string,
    unknown
  >;
  handle["queryPermission"] = async () => {
    if (g["e2eBlind"] === true) {
      g["e2eBlinded"] = true;
      await new Promise(() => {});
    }
    return (await control()).access ?? "granted";
  };
  handle["requestPermission"] = async () => {
    // Chrome asks only during a click.
    const clicked = navigator.userActivation?.isActive ?? false;
    const c = await control();
    if ((c.access ?? "granted") === "granted") return "granted";
    if (!clicked) throw new DOMException("No click", "SecurityError");
    const answer = c.answer ?? "granted";
    if (answer === "granted") await put({ ...c, access: "granted" });
    return answer;
  };

  FileSystemFileHandle.prototype.createWritable = async function (
    this: FileSystemFileHandle,
    ...args
  ) {
    // Only the worker writes the tracker; a page that writes here is the test.
    const c = "document" in g ? {} : await control();
    if (c.slow) await new Promise((r) => setTimeout(r, c.slow));
    if (c.busy) throw new DOMException("Locked", "NoModificationAllowedError");
    return createWritable.apply(this, args);
  };

  const closed = () => new DOMException("Closed", "AbortError");
  g["showSaveFilePicker"] = async (o: { suggestedName: string }) => {
    if ((await control()).save === null) throw closed();
    const h = await (
      await root()
    ).getFileHandle(o.suggestedName, { create: true });
    // The real dialog empties a file that is chosen again.
    await (await createWritable.call(h)).close();
    return h;
  };
  g["showOpenFilePicker"] = async () => {
    const name = (await control()).open;
    if (!name) throw closed();
    return [await (await root()).getFileHandle(name)];
  };
}

/** The product's own `.xlsx` layer, to build and read files on the test's side. */
export interface ExcelLayer {
  tracker: typeof import("../../test/fakes/excel/tracker");
  created: typeof import("../../src/backends/excel/new-tracker");
  workbook: typeof import("../../src/backends/excel/ooxml/workbook");
  xml: typeof import("../../src/backends/excel/ooxml/xml");
  zip: typeof import("../../src/backends/excel/ooxml/zip");
}

let layer: Promise<ExcelLayer> | undefined;

/**
 * Loaded through Vite: the sources read `import.meta.env`, which Playwright's own loader lacks.
 * Once for each test worker.
 */
export function excelLayer(): Promise<ExcelLayer> {
  layer ??= (async () => {
    const server = await createServer({
      configFile: false,
      logLevel: "error",
      resolve: { alias: { "@": path.resolve("src") } },
      server: { middlewareMode: true, ws: false, watch: null },
      optimizeDeps: { noDiscovery: true, include: [] },
    });
    const load = (id: string) => server.ssrLoadModule(id);
    const loaded = {
      tracker: await load("/test/fakes/excel/tracker.ts"),
      created: await load("/src/backends/excel/new-tracker.ts"),
      workbook: await load("/src/backends/excel/ooxml/workbook.ts"),
      xml: await load("/src/backends/excel/ooxml/xml.ts"),
      zip: await load("/src/backends/excel/ooxml/zip.ts"),
    } as unknown as ExcelLayer;
    await server.close();
    return loaded;
  })();
  return layer;
}

export class ExcelDisk {
  private constructor(
    private readonly context: BrowserContext,
    /** A page of the extension's origin that runs no extension code. */
    private readonly page: Page,
  ) {}

  /** Replaces the browser's functions in every page opened from now on and in the worker. */
  static async install(
    context: BrowserContext,
    worker: Worker,
  ): Promise<ExcelDisk> {
    await context.addInitScript(replaceFileFunctions, CONTROL);
    await worker.evaluate(replaceFileFunctions, CONTROL);
    // A worker that Chrome stopped starts with the real functions again.
    context.on("serviceworker", (w) => {
      w.evaluate(replaceFileFunctions, CONTROL).catch(() => {});
    });
    const page = await context.newPage();
    await page.goto(
      `chrome-extension://${new URL(worker.url()).host}/manifest.json`,
    );
    const disk = new ExcelDisk(context, page);
    await disk.control({});
    return disk;
  }

  /** Replaces the whole control record. */
  async control(c: Control): Promise<void> {
    await this.write(CONTROL, Buffer.from(JSON.stringify(c)));
  }

  /** The bytes of a file, or null when there is none. */
  async read(name: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const b64 = await this.page.evaluate(async (file) => {
      try {
        const root = await navigator.storage.getDirectory();
        const bytes = new Uint8Array(
          await (
            await (await root.getFileHandle(file)).getFile()
          ).arrayBuffer(),
        );
        return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(""));
      } catch {
        return null;
      }
    }, name);
    return b64 === null ? null : new Uint8Array(Buffer.from(b64, "base64"));
  }

  /** `<lastModified>:<size>`, which changes with every write. */
  async stamp(name: string): Promise<string> {
    return this.page.evaluate(async (file) => {
      const root = await navigator.storage.getDirectory();
      const f = await (await root.getFileHandle(file)).getFile();
      return `${f.lastModified}:${f.size}`;
    }, name);
  }

  /** Saves a file, as another program would. */
  async write(name: string, bytes: Uint8Array): Promise<void> {
    await this.page.evaluate(
      async ({ file, b64 }) => {
        const root = await navigator.storage.getDirectory();
        const h = await root.getFileHandle(file, { create: true });
        const w = await h.createWritable();
        await w.write(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
        await w.close();
      },
      { file: name, b64: Buffer.from(bytes).toString("base64") },
    );
  }

  async remove(name: string): Promise<void> {
    await this.page.evaluate(async (file) => {
      await (await navigator.storage.getDirectory()).removeEntry(file);
    }, name);
  }
}
