import type { BrowserContext, Page, Worker } from "@playwright/test";
import { checkXlsx, parseStrict, unzip } from "../../test/helpers/check-xlsx";

type Permission = "granted" | "denied";
/** What the next file dialog of a page does. */
type Answer = { file: string } | "suggested" | "close";

interface TestWindow {
  __answer?: Answer;
  __suggested?: string;
  __permission?: Permission;
  __grant?: () => Promise<void>;
  __held?: FileSystemWritableFileStream;
}
interface TestWorker {
  __query?: "granted" | "prompt";
  __createWritable?: FileSystemFileHandle["createWritable"];
  __calls?: string[];
  __resume?: () => void;
}

type Node = ReturnType<typeof parseStrict>;
const findAll = (n: Node, name: string): Node[] => [
  ...(n.name.replace(/^.*:/, "") === name ? [n] : []),
  ...n.kids.flatMap((k) => findAll(k, name)),
];

const decode = (s: string): string =>
  s
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&amp;", "&");

/**
 * Tracker files of a test, in the browser's private file system: its handles live in IndexedDB and
 * open in the worker like those of real files. The pickers and Chrome's answers are replaced (excel LLD §13.1).
 */
export class ExcelFiles {
  private constructor(
    private readonly outside: Page,
    private readonly worker: () => Worker,
  ) {}

  /** Call before a page of the test is opened: the replacements go in with the page. */
  static async install(
    context: BrowserContext,
    extensionId: string,
    worker: () => Worker,
  ): Promise<ExcelFiles> {
    await context.exposeFunction("__grant", () =>
      worker().evaluate(() => {
        (globalThis as TestWorker).__query = "granted";
      }),
    );
    await context.addInitScript(() => {
      const w = window as unknown as TestWindow & typeof window;
      if (location.protocol !== "chrome-extension:") return;
      const file = async (name: string, create: boolean) =>
        (await navigator.storage.getDirectory()).getFileHandle(name, {
          create,
        });
      const next = (): Answer => {
        const a = w.__answer;
        delete w.__answer;
        if (a === undefined || a === "close")
          throw new DOMException("The user aborted a request.", "AbortError");
        return a;
      };
      Object.assign(w, {
        async showSaveFilePicker(o: { suggestedName: string }) {
          w.__suggested = o.suggestedName;
          const a = next();
          const handle = await file(
            typeof a === "string" ? o.suggestedName : a.file,
            true,
          );
          // Like Chrome, the dialog empties the file it returns.
          await (await handle.createWritable()).close();
          return handle;
        },
        async showOpenFilePicker() {
          const a = next();
          return [await file(typeof a === "string" ? "" : a.file, false)];
        },
      });
      Object.assign(FileSystemFileHandle.prototype, {
        async requestPermission() {
          const answer = w.__permission ?? "granted";
          if (answer === "granted") await w.__grant?.();
          return answer;
        },
      });
    });
    // Any file of the extension will do: same origin, none of its code.
    const outside = await context.newPage();
    await outside.goto(`chrome-extension://${extensionId}/icon/16.png`);
    return new ExcelFiles(outside, worker);
  }

  /** The next dialog of this page. */
  async answer(page: Page, answer: Answer): Promise<void> {
    await page.evaluate((a) => {
      (window as unknown as TestWindow).__answer = a;
    }, answer);
  }

  suggestedName(page: Page): Promise<string | undefined> {
    return page.evaluate(() => (window as unknown as TestWindow).__suggested);
  }

  /** How Chrome's question for access ends on this page. */
  async whenAsked(page: Page, permission: Permission): Promise<void> {
    await page.evaluate((p) => {
      (window as unknown as TestWindow).__permission = p;
    }, permission);
  }

  /** Chrome withdraws the access, as after the last tab closed. */
  async withdraw(): Promise<void> {
    await this.worker().evaluate(() => {
      const g = globalThis as TestWorker;
      g.__query = "prompt";
      Object.assign(FileSystemFileHandle.prototype, {
        queryPermission: async () => g.__query,
      });
    });
  }

  /** Another program keeps the file open; `false` lets it go. */
  async lock(on: boolean): Promise<void> {
    await this.worker().evaluate((locked) => {
      const g = globalThis as TestWorker;
      const proto = FileSystemFileHandle.prototype;
      g.__createWritable ??= proto.createWritable;
      proto.createWritable = locked
        ? () =>
            Promise.reject(
              new DOMException("locked", "NoModificationAllowedError"),
            )
        : g.__createWritable;
    }, on);
  }

  /**
   * Another program opens the file for writing and keeps it; `release` lets it go. Unlike `lock`,
   * a new worker finds the file held too.
   */
  async hold(name: string): Promise<void> {
    await this.outside.evaluate(async (n) => {
      const dir = await navigator.storage.getDirectory();
      const file = await dir.getFileHandle(n);
      // Not in TypeScript's DOM library.
      const create = file.createWritable.bind(file) as (o: {
        mode: "exclusive";
        keepExistingData: true;
      }) => Promise<FileSystemWritableFileStream>;
      (window as unknown as TestWindow).__held = await create({
        mode: "exclusive",
        keepExistingData: true,
      });
    }, name);
  }

  async release(): Promise<void> {
    await this.outside.evaluate(async () => {
      await (window as unknown as TestWindow).__held?.abort();
    });
  }

  /** The next saves stop just before the file, until `resume`. */
  async stall(): Promise<void> {
    await this.worker().evaluate(() => {
      const g = globalThis as TestWorker;
      const proto = FileSystemFileHandle.prototype;
      const real = (g.__createWritable ??= proto.createWritable);
      const gate = new Promise<void>((open) => (g.__resume = open));
      proto.createWritable = async function (this: FileSystemFileHandle, ...a) {
        await gate;
        return real.apply(this, a);
      };
    });
  }

  async resume(): Promise<void> {
    await this.worker().evaluate(() => (globalThis as TestWorker).__resume?.());
  }

  /** Another program writes the file. */
  async write(name: string, bytes: Uint8Array): Promise<void> {
    await this.outside.evaluate(
      async ([n, b64]) => {
        const dir = await navigator.storage.getDirectory();
        const w = await (
          await dir.getFileHandle(n, { create: true })
        ).createWritable();
        await w.write(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)));
        await w.close();
      },
      [name, Buffer.from(bytes).toString("base64")] as const,
    );
  }

  async remove(name: string): Promise<void> {
    await this.outside.evaluate(
      async (n) => (await navigator.storage.getDirectory()).removeEntry(n),
      name,
    );
  }

  /** The names of all files. */
  names(): Promise<string[]> {
    return this.outside.evaluate(async () => {
      const dir = await navigator.storage.getDirectory();
      const out: string[] = [];
      for await (const name of dir.keys()) out.push(name);
      return out;
    });
  }

  async read(name: string): Promise<{ bytes: Buffer; modified: number }> {
    const { b64, modified } = await this.outside.evaluate(async (n) => {
      const dir = await navigator.storage.getDirectory();
      const open = async () => {
        const f = await (await dir.getFileHandle(n)).getFile();
        return [f, new Uint8Array(await f.arrayBuffer())] as const;
      };
      // A save that replaces the file at this moment ends the read of the old one: look again.
      const again = async (left: number): ReturnType<typeof open> => {
        try {
          return await open();
        } catch (e) {
          if (left === 0) throw e;
          await new Promise((r) => setTimeout(r, 50));
          return again(left - 1);
        }
      };
      const [f, u] = await again(5);
      let s = "";
      for (const b of u) s += String.fromCharCode(b);
      return { b64: btoa(s), modified: f.lastModified };
    }, name);
    return { bytes: Buffer.from(b64, "base64"), modified };
  }

  /** What is wrong with the file by the independent check; empty for a good one. */
  async problems(name: string): Promise<string[]> {
    return checkXlsx((await this.read(name)).bytes);
  }

  /** The rows of the `Statuses` tab, without rows that were emptied. */
  async statuses(name: string): Promise<{ label: string; category: string }[]> {
    return statusesOf((await this.read(name)).bytes);
  }

  /** The rows of the first tab as records by header; dates stay serial numbers. */
  async jobs(name: string): Promise<Record<string, string>[]> {
    return jobsOf((await this.read(name)).bytes);
  }
}

/** The rows of one part of a workbook as records by header, read without the extension's own code. */
function recordsOf(
  files: Map<string, Buffer>,
  sheet: (part: (path: string) => Node, all: typeof findAll) => string,
): Record<string, string>[] {
  const part = (path: string) =>
    parseStrict((files.get(path) ?? Buffer.from("<none/>")).toString("utf8"));
  const text = (n: Node) =>
    decode(
      findAll(n, "t")
        .map((t) => t.text)
        .join(""),
    );
  const shared = findAll(part("xl/sharedStrings.xml"), "si").map(text);
  const rows = findAll(part(sheet(part, findAll)), "row").map((r) => {
    const cells: Record<string, string> = {};
    for (const c of findAll(r, "c")) {
      const v = findAll(c, "v")[0]?.text ?? "";
      const at = (c.attrs["r"] ?? "").replace(/\d+/g, "");
      cells[at] =
        c.attrs["t"] === "s"
          ? (shared[Number(v)] ?? "")
          : c.attrs["t"] === "inlineStr"
            ? text(c)
            : decode(v);
    }
    return cells;
  });
  const [head = {}, ...body] = rows;
  return body.map((r) =>
    Object.fromEntries(
      Object.entries(head).map(([at, name]) => [name, r[at] ?? ""]),
    ),
  );
}

/** The first tab of a workbook. */
export function jobsOf(bytes: Uint8Array): Record<string, string>[] {
  return recordsOf(unzip(bytes), () => "xl/worksheets/sheet1.xml").filter(
    (r) => r["Company"] !== "",
  );
}

/** The `Statuses` tab, found by its name and the workbook's relationships. */
export function statusesOf(
  bytes: Uint8Array,
): { label: string; category: string }[] {
  return recordsOf(unzip(bytes), (part, all) => {
    const id = all(part("xl/workbook.xml"), "sheet").find(
      (s) => s.attrs["name"] === "Statuses",
    )?.attrs["r:id"];
    const target = all(part("xl/_rels/workbook.xml.rels"), "Relationship").find(
      (r) => r.attrs["Id"] === id,
    )?.attrs["Target"];
    if (target === undefined) throw new Error("no Statuses tab");
    return target.startsWith("/") ? target.slice(1) : `xl/${target}`;
  })
    .map((r) => ({ label: r["Label"] ?? "", category: r["Category"] ?? "" }))
    .filter((r) => r.label !== "" || r.category !== "");
}
