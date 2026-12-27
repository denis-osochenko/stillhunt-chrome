import type { BrowserContext, Worker } from "@playwright/test";

/**
 * Files on "the user's computer", kept in the browser's private storage: Chrome's file dialogs cannot be clicked in a
 * test, so they are replaced by functions that return one of these. Chrome's permission is replaced the same way.
 */
export class ExcelFiles {
  private constructor(private readonly worker: Worker) {}

  /** Replaces the dialogs and the permission in every page of the extension opened from now on, and in the worker. */
  static async install(
    context: BrowserContext,
    worker: Worker,
  ): Promise<ExcelFiles> {
    await context.addInitScript(patchFiles);
    await worker.evaluate(patchFiles);
    return new ExcelFiles(worker);
  }

  private async remember(values: Record<string, unknown>): Promise<void> {
    await this.worker.evaluate(async (v) => {
      await (
        globalThis as unknown as {
          chrome: { storage: { local: { set(v: object): Promise<void> } } };
        }
      ).chrome.storage.local.set(v);
    }, values);
  }

  /** What the next dialogs do: return this file, or are closed with null. */
  async pick(name: string | null): Promise<void> {
    await this.remember({ e2ePick: name });
  }

  /** Whether Chrome lets the files be used, and what the user answers when it asks. */
  async access(now: "granted" | "prompt", answer = "granted"): Promise<void> {
    await this.remember({ e2eAccess: now, e2eAnswer: answer });
  }

  /** Makes every save fail with this DOMException until called with null. */
  async failSaves(name: string | null): Promise<void> {
    await this.worker.evaluate((n) => {
      (globalThis as { e2eFail?: string | null }).e2eFail = n;
    }, name);
  }

  async write(name: string, bytes: Uint8Array): Promise<void> {
    await this.worker.evaluate(
      async ([file, base64]) => {
        const root = await navigator.storage.getDirectory();
        const handle = await root.getFileHandle(file as string, {
          create: true,
        });
        const out = await handle.createWritable();
        await out.write(
          Uint8Array.from(atob(base64 as string), (c) => c.charCodeAt(0)),
        );
        await out.close();
      },
      [name, Buffer.from(bytes).toString("base64")],
    );
  }

  async read(name: string): Promise<Uint8Array> {
    const base64 = await this.worker.evaluate(async (file) => {
      const open = async () => {
        const root = await navigator.storage.getDirectory();
        return (await (await root.getFileHandle(file)).getFile()).arrayBuffer();
      };
      // While a save swaps the content in, private storage has no such file for a moment.
      const data = await open().catch(async () => {
        await new Promise((r) => setTimeout(r, 50));
        return open();
      });
      const bytes = new Uint8Array(data);
      let text = "";
      for (const b of bytes) text += String.fromCharCode(b);
      return btoa(text);
    }, name);
    return new Uint8Array(Buffer.from(base64, "base64"));
  }

  async remove(name: string): Promise<void> {
    await this.worker.evaluate(async (file) => {
      await (await navigator.storage.getDirectory()).removeEntry(file);
    }, name);
  }

  /** The names of all files. */
  async names(): Promise<string[]> {
    return this.worker.evaluate(async () => {
      const root = (await navigator.storage.getDirectory()) as unknown as {
        keys(): AsyncIterable<string>;
      };
      const names: string[] = [];
      for await (const name of root.keys()) names.push(name);
      return names;
    });
  }
}

/** Runs in the page and in the worker, so it uses nothing from outside. */
function patchFiles(): void {
  const scope = globalThis as unknown as {
    chrome?: {
      storage?: {
        local: { get(k: string): Promise<Record<string, unknown>> } & {
          set(v: object): Promise<void>;
        };
      };
    };
    e2eFail?: string | null;
    showSaveFilePicker?: unknown;
    showOpenFilePicker?: unknown;
  };
  const storage = scope.chrome?.storage?.local;
  if (storage === undefined) return; // a job site
  const get = async (key: string): Promise<unknown> =>
    (await storage.get(key))[key];
  const proto = FileSystemFileHandle.prototype as unknown as Record<
    string,
    (...a: unknown[]) => Promise<unknown>
  >;
  proto.queryPermission = async () => (await get("e2eAccess")) ?? "granted";
  proto.requestPermission = async () => {
    const answer = (await get("e2eAnswer")) ?? "granted";
    if (answer === "granted") await storage.set({ e2eAccess: "granted" });
    return answer;
  };
  const createWritable = proto.createWritable as (
    this: unknown,
    ...a: unknown[]
  ) => Promise<unknown>;
  proto.createWritable = async function (this: unknown, ...a: unknown[]) {
    if (scope.e2eFail) throw new DOMException("e2e", scope.e2eFail);
    return createWritable.apply(this, a);
  };
  const picked = async (fallback?: string): Promise<FileSystemFileHandle> => {
    const name = await get("e2ePick");
    if (name === null) throw new DOMException("closed", "AbortError");
    const root = await navigator.storage.getDirectory();
    return root.getFileHandle((name as string | undefined) ?? fallback ?? "", {
      create: fallback !== undefined,
    });
  };
  if (!("window" in globalThis)) return;
  scope.showSaveFilePicker = (o: { suggestedName: string }) =>
    picked(o.suggestedName);
  scope.showOpenFilePicker = async () => [await picked()];
}
